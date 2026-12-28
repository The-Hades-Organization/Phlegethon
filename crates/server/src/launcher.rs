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
    /// Always `UNIT` outside the tests of this file: nothing at run time chooses the unit or the program.
    unit: &'static str,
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
        Ok(Self { unit: UNIT, program, environment })
    }

    fn start_arguments(&self) -> Vec<OsString> {
        let mut arguments = vec![OsString::from(format!("--unit={}", self.unit))];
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
        command("systemctl", &["--user", "show", "--property=ActiveState", "--value", self.unit].map(OsString::from))
            .is_ok_and(|state| matches!(state.as_str(), "active" | "activating" | "deactivating"))
    }
    fn start(&self) -> Result<(), String> {
        command("systemd-run", &self.start_arguments()).map(drop)
    }
    fn stop(&self) -> Result<(), String> {
        command("systemctl", &["--user", "stop", self.unit].map(OsString::from)).map(drop)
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
            unit: UNIT,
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

    /// Takes the lock, writes one line per second and ends on SIGINT, like the load test, but loads nothing.
    const REHEARSAL: &str = r##"#!/bin/bash
[ "$1" = test ] || exit 9
exec 9>"$PHLEGETHON_DATA/teste.lock"; flock -n 9 || exit 1
mkdir -p "$PHLEGETHON_DATA/logs"; log="$PHLEGETHON_DATA/logs/log-$(date +%Y%m%d-%H%M%S).csv"
trap 'echo "# INTERROMPIDO pelo usuario | ensaio" >> "$log"; exit 2' INT
echo hora,fase,cpu_C,nvme_C,gpu_C,gpu_W,gpu_uso,power_brake,apu_W > "$log"
for i in {1..120}; do
    phase=repouso; [ "$i" -gt 4 ] && phase=cpu
    echo "$(date '+%F %T'),$phase,$((40 + i % 9)),41,42,12.5,3,Not Active,15" >> "$log"; sleep 1
done
"##;

    /// The real path through systemd, with a harmless program in a unit of its own:
    /// `cargo test -p phlegethon-server -- --ignored rehearsal`
    #[tokio::test]
    #[ignore = "starts a unit in the systemd of the user"]
    async fn rehearsal_of_start_and_stop() {
        use axum::body::{Body, to_bytes};
        use phlegethon_core::{config::Config, paths::DataDir};
        use std::{fs, os::unix::fs::PermissionsExt, thread::sleep, time::Duration};
        use tower::ServiceExt;

        let dir = tempfile::tempdir().unwrap();
        let program = dir.path().join("fake phlegethon");
        fs::write(&program, REHEARSAL).unwrap();
        fs::set_permissions(&program, fs::Permissions::from_mode(0o755)).unwrap();
        let data = DataDir::new(dir.path().join("some data"));
        fs::create_dir_all(data.root()).unwrap();
        let environment = vec![("PHLEGETHON_DATA", data.root().to_path_buf())];
        let systemd = Systemd { unit: "phlegethon-ensaio", program, environment };
        let app = crate::App::new(&data, &Config::default(), true, Box::new(systemd)).unwrap();
        let call = async |method: &str, route: &str| {
            let request = axum::http::Request::builder()
                .method(method)
                .uri(format!("/api/teste{route}"))
                .header("host", "localhost")
                .header("x-painel", "1");
            let response = crate::router(app.clone()).oneshot(request.body(Body::empty()).unwrap()).await.unwrap();
            let status = response.status().as_u16();
            (status, String::from_utf8(to_bytes(response.into_body(), 9999).await.unwrap().to_vec()).unwrap())
        };

        assert_eq!(call("POST", "/iniciar").await, (200, "{\"ok\":true}".into()));
        sleep(Duration::from_secs(2));
        let state: serde_json::Value = serde_json::from_str(&call("GET", "").await.1).unwrap();
        let second = call("POST", "/iniciar").await;
        let held = locked(&data.test_lock());
        let stopped = call("POST", "/parar").await;
        // Checked only now, so that a failure does not leave the unit running.
        assert_eq!((&state["rodando"], &state["fase"]), (&true.into(), &"repouso".into()), "{state}");
        assert_eq!((second.0, held, stopped.0), (409, true, 200), "{second:?} {stopped:?}");
        assert!(!app.launcher.active() && !locked(&data.test_lock()));
        let log = fs::read_dir(data.logs()).unwrap().next().unwrap().unwrap().path();
        assert!(fs::read_to_string(log).unwrap().contains("# INTERROMPIDO"));
        assert_eq!(call("POST", "/parar").await, (409, "Nenhum teste em andamento.".into()));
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
