//! File locations. `PHLEGETHON_DATA` and `PHLEGETHON_CONFIG` override the XDG defaults.
use std::path::{Path, PathBuf};

fn xdg(var: &str, fallback: &str) -> PathBuf {
    match std::env::var_os(var) {
        Some(v) if Path::new(&v).is_absolute() => PathBuf::from(v),
        _ => home().join(fallback),
    }
}

pub fn home() -> PathBuf {
    std::env::var_os("HOME").map_or_else(|| PathBuf::from("/"), PathBuf::from)
}

pub fn config_file() -> PathBuf {
    std::env::var_os("PHLEGETHON_CONFIG")
        .map_or_else(|| xdg("XDG_CONFIG_HOME", ".config").join("phlegethon/config.toml"), PathBuf::from)
}

/// One data root. The simulated data has the same layout under `demo/`, and the two never mix.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DataDir(PathBuf);

impl DataDir {
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self(root.into())
    }
    pub fn from_env() -> Self {
        Self(
            std::env::var_os("PHLEGETHON_DATA")
                .map_or_else(|| xdg("XDG_DATA_HOME", ".local/share").join("phlegethon"), PathBuf::from),
        )
    }
    pub fn root(&self) -> &Path {
        &self.0
    }
    pub fn database(&self) -> PathBuf {
        self.0.join(crate::db::FILE)
    }
    /// Load-test logs, `log-YYYYMMDD-HHMMSS.csv`.
    pub fn logs(&self) -> PathBuf {
        self.0.join("logs")
    }
    /// Weather cache, `YYYY-MM-DD.json`.
    pub fn weather(&self) -> PathBuf {
        self.0.join("weather")
    }
    /// Held with an exclusive `flock` by the running load test, whoever started it.
    pub fn test_lock(&self) -> PathBuf {
        self.0.join("test.lock")
    }
    pub fn collector_lock(&self) -> PathBuf {
        self.0.join("collector.lock")
    }
    pub fn demo(&self) -> Self {
        Self(self.0.join("demo"))
    }
}
