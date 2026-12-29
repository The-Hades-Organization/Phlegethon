//! Read-only sensors: hwmon, `/proc`, the power supplies and NVML. Nothing here needs root or changes a setting.
mod machine;
mod nvml;
mod power;

pub use machine::Machine;
pub use power::power_source;

use phlegethon_core::power::PowerSource;

/// NVML clock-event reason: the board asked the GPU to slow down because of power.
pub const HW_POWER_BRAKE: u64 = 0x80;

/// One reading. A sensor that is missing or failed is `None`, never zero.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Reading {
    pub cpu_c: Option<f64>,
    pub cpu_use: Option<f64>,
    pub cpu_mhz: Option<i64>,
    pub apu_w: Option<f64>,
    pub gpu: Option<Gpu>,
    pub ssd_c: Option<f64>,
    pub ssd_read_kbs: Option<i64>,
    pub ssd_written_kbs: Option<i64>,
    pub ram_mb: Option<i64>,
    pub swap_mb: Option<i64>,
    pub power_source: Option<PowerSource>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Gpu {
    pub temp_c: i64,
    pub use_pct: Option<i64>,
    pub power_w: Option<f64>,
    /// The limit in force. On a laptop it moves with the power source, and also by itself.
    pub power_limit_w: Option<f64>,
    pub clock_mhz: Option<i64>,
    pub mem_mb: Option<i64>,
    pub fan_pct: Option<i64>,
    /// NVML clock-event reasons bitmask.
    pub reasons: Option<u64>,
}

/// What the collector and the load test read from. Tests use a fake one.
pub trait Source {
    fn read(&mut self) -> Reading;
}
