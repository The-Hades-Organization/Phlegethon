//! Per-user install: no root, nothing outside the home. Running it again updates the files.
use anyhow::{Context, Result, bail};
use phlegethon_core::{
    db, legacy,
    lock::TestLock,
    paths::{self, DataDir},
};
use std::{
    fs,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    process::Command,
    thread::sleep,
    time::{Duration, Instant},
};

const COLLECTOR: &str = include_str!("../../../packaging/phlegethon-collector.service");
const PANEL: &str = include_str!("../../../packaging/phlegethon.service");
const DESKTOP: &str = include_str!("../../../packaging/phlegethon.desktop");
const ICON: &str = include_str!("../../../assets/icon.svg");

const COLLECTOR_UNIT: &str = "phlegethon-collector.service";
const UNITS: &str = ".config/systemd/user";
/// The migration of an older history takes a moment. After this, the install only says that it goes on.
const MIGRATION: Duration = Duration::from_secs(60);

pub fn run() -> Result<()> {
    // Held to the end: a running test refuses the install, and no test starts in the middle of it.
    let data = DataDir::from_env();
    let _no_test = TestLock::acquire(&data).context("nada foi instalado; espere o teste terminar ou pare-o")?;
    for unit in ["phlegethon-test.service", legacy::TEST_UNIT] {
        if systemctl(&["--quiet", "is-active", unit]).is_ok() {
            bail!("nada foi instalado: há um teste de carga em andamento. Espere terminar ou pare-o");
        }
    }
    let home = paths::home();
    let binary = home.join(".local/bin/phlegethon");
    replace(&binary, &fs::read(std::env::current_exe()?)?, 0o755)?;
    for (file, text) in files(&home, &binary) {
        replace(&file, text.as_bytes(), 0o644)?;
    }
    start_services(&home.join(UNITS), &mut systemctl)?;
    if legacy::has_demo(&data) || outdated(&data.demo()) {
        phlegethon_collector::demo::generate(&data)?;
    }
    println!("Instalado em {}.", binary.display());
    let deadline = Instant::now() + MIGRATION;
    let migrating = || legacy::pending(&data) || outdated(&data);
    while migrating() && Instant::now() < deadline {
        sleep(Duration::from_millis(100));
    }
    if migrating() {
        println!("O histórico ainda está sendo convertido. Veja: journalctl --user -u phlegethon-collector");
    } else {
        println!("O coletor já está medindo.");
    }
    println!("Abra pelo menu ou com: phlegethon open");
    Ok(())
}

/// Whether there is a history in the schema of an earlier version.
fn outdated(data: &DataDir) -> bool {
    let file = data.database();
    file.exists() && db::open_reader(&file).and_then(|db| db::outdated(&db)).unwrap_or(false)
}

/// Replaces the services of any earlier version. The old collector is gone before the new one starts.
fn start_services(units: &Path, systemctl: &mut dyn FnMut(&[&str]) -> Result<()>) -> Result<()> {
    systemctl(&["daemon-reload"])?;
    systemctl(&["enable", COLLECTOR_UNIT])?;
    let old = units.join(legacy::COLLECTOR_UNIT);
    if let Ok(text) = fs::read_to_string(&old) {
        // Waits until the process has ended.
        systemctl(&["disable", "--now", legacy::COLLECTOR_UNIT])?;
        if text.lines().any(|l| l == "ExecStart=%h/.local/bin/phlegethon collect") {
            fs::remove_file(&old).with_context(|| old.display().to_string())?;
            systemctl(&["daemon-reload"])?;
        } else {
            println!("{} não é desta ferramenta: foi desativado, mas o arquivo ficou.", old.display());
        }
    }
    systemctl(&["restart", COLLECTOR_UNIT])?;
    systemctl(&["try-restart", "phlegethon.service"])
}

fn files(home: &Path, binary: &Path) -> [(PathBuf, String); 4] {
    let units = home.join(UNITS);
    let share = home.join(".local/share");
    [
        (units.join(COLLECTOR_UNIT), COLLECTOR.into()),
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

    /// Runs the services part over `old`, and returns the calls and whether the old file is still there.
    fn upgrade(old: Option<&str>, failing: &str) -> (Vec<String>, bool, bool) {
        let dir = std::env::temp_dir().join(format!("phlegethon-units-{}-{failing}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join(legacy::COLLECTOR_UNIT);
        if let Some(text) = old {
            fs::write(&file, text).unwrap();
        }
        let mut calls = Vec::new();
        let result = start_services(&dir, &mut |args| {
            calls.push(args.join(" "));
            if args[0] == failing { bail!("failed") } else { Ok(()) }
        });
        let kept = file.exists();
        fs::remove_dir_all(dir).unwrap();
        (calls, kept, result.is_ok())
    }

    #[test]
    fn the_old_collector_is_gone_before_the_new_one_starts() {
        let stop = format!("disable --now {}", legacy::COLLECTOR_UNIT);
        let restart = format!("restart {COLLECTOR_UNIT}");
        let at = |calls: &[String], call: &str| calls.iter().position(|c| c == call);
        // The packaged file of the earlier versions had the same text.
        let (calls, kept, _) = upgrade(Some(COLLECTOR), "");
        assert!(!kept && at(&calls, &stop).unwrap() < at(&calls, &restart).unwrap(), "{calls:?}");

        let (calls, kept, _) = upgrade(Some("[Service]\nExecStart=/opt/other\n"), "");
        assert!(kept && at(&calls, &stop) < at(&calls, &restart), "only our own file is removed");

        let (calls, kept, ok) = upgrade(Some(COLLECTOR), "disable");
        assert!(kept && !ok && at(&calls, &restart).is_none(), "the old one may still be running: {calls:?}");

        let (calls, _, ok) = upgrade(None, "");
        assert!(ok && at(&calls, &stop).is_none(), "{calls:?}");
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
