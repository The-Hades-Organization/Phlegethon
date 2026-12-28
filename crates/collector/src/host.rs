//! What the collector reads from the system besides the sensors. The locations are fields so tests can fake them.
use crate::steam;
use anyhow::Context;
use phlegethon_core::paths;
use std::{collections::BTreeMap, fs, path::PathBuf};

pub struct Host {
    pub proc: PathBuf,
    pub steamapps: PathBuf,
}

impl Host {
    pub fn real() -> Self {
        Self { proc: "/proc".into(), steamapps: paths::home().join(".local/share/Steam/steamapps") }
    }

    pub fn boot_id(&self) -> anyhow::Result<String> {
        let file = self.proc.join("sys/kernel/random/boot_id");
        Ok(fs::read_to_string(&file).with_context(|| file.display().to_string())?.trim().to_owned())
    }

    pub fn boot_time(&self, now: i64) -> anyhow::Result<i64> {
        Ok((now as f64 - self.uptime().context("reading the uptime")?) as i64)
    }

    fn uptime(&self) -> Option<f64> {
        fs::read_to_string(self.proc.join("uptime")).ok()?.split_whitespace().next()?.parse().ok()
    }

    /// Steam games that are running, focused or not, and when each one started.
    pub fn games(&self, now: i64) -> BTreeMap<String, i64> {
        self.uptime().map_or_else(BTreeMap::new, |up| steam::running(&self.proc, now as f64 - up))
    }
}
