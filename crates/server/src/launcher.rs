//! Starts and stops the load test as its own systemd unit: one at a time, and it outlives the panel.
use anyhow::Context;
use std::{
    ffi::OsString,
    fs::{File, TryLockError},
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

const UNIT: &str = "phlegethon-teste";

pub trait Launcher: Send + Sync {
    fn active(&self) -> bool;
    /// The error is the tool's own message, shown to the person.
    fn start(&self) -> Result<(), String>;
    fn stop(&self) -> Result<(), String>;
}

pub struct Systemd {
    /// Resolved at startup: after an upgrade, `/proc/self/exe` would point to a deleted file.
    program: PathBuf,
    environment: Vec<(&'static str, PathBuf)>,
}

impl Systemd {
    pub fn from_env() -> anyhow::Result<Self> {
        let program = std::env::current_exe().context("cannot find this executable")?;
        let environment = ["PHLEGETHON_DATA", "PHLEGETHON_CONFIG"]
            .into_iter()
            .filter_map(|name| Some((name, std::env::var_os(name)?)))
            // The unit runs in another directory.
            .map(|(name, value)| Ok((name, std::path::absolute(value)?)))
            .collect::<std::io::Result<_>>()?;
        Ok(Self { program, environment })
    }

    fn start_arguments(&self) -> Vec<OsString> {
        let mut arguments = vec![OsString::from(format!("--unit={UNIT}"))];
        arguments.extend(
            [
                "--user",
                "--collect",
                "--description=Phlegethon: teste de carga",
                "--property=KillSignal=SIGINT",
                "--property=TimeoutStopSec=15",
                "--property=RuntimeMaxSec=1800",
            ]
            .map(OsString::from),
        );
        for (name, value) in &self.environment {
            let mut argument = OsString::from(format!("--setenv={name}="));
            argument.push(value);
            arguments.push(argument);
        }
        arguments.extend(["--".into(), self.program.clone().into(), "test".into()]);
        arguments
    }
}

fn command(program: &str, arguments: &[OsString]) -> Result<String, String> {
    let output =
        Command::new(program).args(arguments).stdin(Stdio::null()).output().map_err(|e| format!("{program}: {e}"))?;
    let text = |bytes: &[u8]| String::from_utf8_lossy(bytes).trim().to_string();
    if output.status.success() { Ok(text(&output.stdout)) } else { Err(text(&output.stderr)) }
}

impl Launcher for Systemd {
    fn active(&self) -> bool {
        // `is-active` exits with an error for "activating", so the state is read from `show`.
        command("systemctl", &["--user", "show", "--property=ActiveState", "--value", UNIT].map(OsString::from))
            .is_ok_and(|state| matches!(state.as_str(), "active" | "activating" | "deactivating"))
    }
    fn start(&self) -> Result<(), String> {
        command("systemd-run", &self.start_arguments()).map(drop)
    }
    fn stop(&self) -> Result<(), String> {
        command("systemctl", &["--user", "stop", UNIT].map(OsString::from)).map(drop)
    }
}

/// Whether a running test holds the lock, whoever started it.
pub fn locked(file: &Path) -> bool {
    // Never creates the file, and releases at once: a test starting right now must find it free.
    File::open(file).is_ok_and(|f| matches!(f.try_lock_shared(), Err(TryLockError::WouldBlock)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_unit_has_the_safety_limits_and_the_same_data() {
        let systemd = Systemd {
            program: "/opt/a b/phlegethon".into(),
            environment: vec![("PHLEGETHON_DATA", "/tmp/some data".into())],
        };
        let arguments: Vec<String> = systemd.start_arguments().into_iter().map(|a| a.into_string().unwrap()).collect();
        for expected in [
            "--user",
            "--unit=phlegethon-teste",
            "--property=KillSignal=SIGINT",
            "--property=TimeoutStopSec=15",
            "--property=RuntimeMaxSec=1800",
            "--setenv=PHLEGETHON_DATA=/tmp/some data",
        ] {
            assert!(arguments.iter().any(|a| a == expected), "{expected}");
        }
        assert_eq!(arguments[arguments.len() - 3..], ["--", "/opt/a b/phlegethon", "test"]);
    }

    #[test]
    fn the_lock_tells_a_test_started_anywhere() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("teste.lock");
        assert!(!locked(&file));
        assert!(!file.exists());
        let test = File::create(&file).unwrap();
        assert!(!locked(&file));
        test.lock().unwrap();
        assert!(locked(&file));
        drop(test);
        assert!(!locked(&file));
    }
}
