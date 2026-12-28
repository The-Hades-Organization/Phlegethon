//! Per-user install: no root, nothing outside the home. Running it again updates the files.
use anyhow::{Context, Result, bail};
use phlegethon_core::paths;
use std::{
    fs,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    process::Command,
};

const COLLECTOR: &str = include_str!("../../../packaging/phlegethon-coletor.service");
const PANEL: &str = include_str!("../../../packaging/phlegethon.service");
const DESKTOP: &str = include_str!("../../../packaging/phlegethon.desktop");
const ICON: &str = include_str!("../../../assets/icon.svg");

pub fn run() -> Result<()> {
    let home = paths::home();
    let binary = home.join(".local/bin/phlegethon");
    replace(&binary, &fs::read(std::env::current_exe()?)?, 0o755)?;
    for (file, text) in files(&home, &binary) {
        replace(&file, text.as_bytes(), 0o644)?;
    }
    systemctl(&["daemon-reload"])?;
    systemctl(&["enable", "phlegethon-coletor.service"])?;
    systemctl(&["restart", "phlegethon-coletor.service"])?;
    systemctl(&["try-restart", "phlegethon.service"])?;
    println!("Instalado em {}. O coletor já está medindo.", binary.display());
    println!("Abra pelo menu ou com: phlegethon open");
    Ok(())
}

fn files(home: &Path, binary: &Path) -> [(PathBuf, String); 4] {
    let units = home.join(".config/systemd/user");
    let share = home.join(".local/share");
    [
        (units.join("phlegethon-coletor.service"), COLLECTOR.into()),
        (units.join("phlegethon.service"), PANEL.into()),
        (share.join("applications/phlegethon.desktop"), DESKTOP.replace("@BIN@", &format!("\"{}\"", binary.display()))),
        (share.join("icons/hicolor/scalable/apps/phlegethon.svg"), ICON.into()),
    ]
}

/// Writes beside the target and renames over it: a running binary cannot be written to, but it can be replaced.
fn replace(file: &Path, content: &[u8], mode: u32) -> Result<()> {
    let dir = file.parent().context("file without a directory")?;
    fs::create_dir_all(dir).with_context(|| dir.display().to_string())?;
    let new = file.with_extension("new");
    fs::write(&new, content).with_context(|| new.display().to_string())?;
    fs::set_permissions(&new, fs::Permissions::from_mode(mode))?;
    fs::rename(&new, file).with_context(|| file.display().to_string())
}

fn systemctl(args: &[&str]) -> Result<()> {
    if Command::new("systemctl").arg("--user").args(args).status().context("systemctl")?.success() {
        return Ok(());
    }
    bail!("systemctl --user {} falhou", args.join(" "))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn everything_stays_in_the_home_and_points_to_the_binary() {
        let home = Path::new("/home/someone");
        let files = files(home, &home.join(".local/bin/phlegethon"));
        assert!(files.iter().all(|(f, _)| f.starts_with(home)));
        let desktop = &files[2].1;
        assert!(desktop.contains("Exec=\"/home/someone/.local/bin/phlegethon\" open --test"), "{desktop}");
        assert!(!desktop.contains("@BIN@"));
    }

    #[test]
    fn replacing_keeps_no_leftover() {
        let dir = std::env::temp_dir().join(format!("phlegethon-install-{}", std::process::id()));
        let file = dir.join("bin/phlegethon");
        for text in ["one", "two"] {
            replace(&file, text.as_bytes(), 0o755).unwrap();
        }
        assert_eq!(fs::read_to_string(&file).unwrap(), "two");
        assert_eq!(fs::read_dir(file.parent().unwrap()).unwrap().count(), 1);
        fs::remove_dir_all(dir).unwrap();
    }
}
