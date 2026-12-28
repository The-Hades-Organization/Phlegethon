//! Optional TOML config. Without a file, everything works except the outdoor temperature.
use serde::Deserialize;
use std::path::Path;

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Config {
    pub location: Option<Location>,
    pub limits: Limits,
    pub storage: Storage,
    pub panel: Panel,
    pub focus: Focus,
}

/// Where to ask Open-Meteo for the outdoor temperature.
#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Location {
    pub city: String,
    pub latitude: f64,
    pub longitude: f64,
    /// IANA name, such as `America/Sao_Paulo`.
    pub timezone: String,
}

/// Load-test cut-offs in °C. A config can lower them, never raise them above the defaults.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Limits {
    pub cpu_c: u32,
    pub gpu_c: u32,
    pub ssd_c: u32,
}

impl Default for Limits {
    fn default() -> Self {
        Self { cpu_c: 90, gpu_c: 90, ssd_c: 80 }
    }
}

impl Limits {
    pub fn effective(self) -> Self {
        let max = Self::default();
        Self { cpu_c: self.cpu_c.min(max.cpu_c), gpu_c: self.gpu_c.min(max.gpu_c), ssd_c: self.ssd_c.min(max.ssd_c) }
    }
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Storage {
    /// Above this, the oldest raw samples go away. The per-minute summaries stay.
    pub cap_mb: u32,
}

impl Default for Storage {
    fn default() -> Self {
        Self { cap_mb: 1000 }
    }
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Panel {
    pub port: u16,
}

impl Default for Panel {
    fn default() -> Self {
        Self { port: 8766 }
    }
}

/// Which app is in focus, by window class. Titles are never kept.
#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Focus {
    pub enabled: bool,
}

impl Default for Focus {
    fn default() -> Self {
        Self { enabled: true }
    }
}

impl Config {
    pub fn load(file: &Path) -> anyhow::Result<Self> {
        match std::fs::read_to_string(file) {
            Ok(text) => toml::from_str(&text).map_err(|e| anyhow::anyhow!("{}: {e}", file.display())),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Self::default()),
            Err(e) => Err(anyhow::anyhow!("{}: {e}", file.display())),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_config_can_only_lower_the_limits() {
        let c: Config = toml::from_str("[limits]\ncpu_c = 120\nssd_c = 70\n").unwrap();
        assert_eq!(c.limits.effective(), Limits { cpu_c: 90, gpu_c: 90, ssd_c: 70 });
    }

    #[test]
    fn a_typo_is_an_error_and_a_missing_file_is_not() {
        assert!(toml::from_str::<Config>("[limit]\ncpu_c = 70\n").is_err());
        assert!(Config::load(Path::new("/nonexistent/config.toml")).is_ok());
    }
}
