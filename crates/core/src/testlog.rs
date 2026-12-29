//! The load-test log: a CSV that survives a power cut, because every line is synced before the next one.
//!
//! The words and the phase names are part of the format. What comes after them is for the person, in Portuguese.

/// New columns go last: the logs from before the RAM and SSD phases end at `apu_W`, and the ones from before the power
/// limit and the power source were recorded end at `ssd_written_kBs`.
pub const HEADER: &str = "time,phase,cpu_C,nvme_C,gpu_C,gpu_W,gpu_use,power_brake,apu_W,ram_MB,ssd_read_kBs,\
                          ssd_written_kBs,gpu_limit_W,power_source";
/// First word of the last line, `# DONE | ...`. A log without one stopped with the machine.
pub const DONE: &str = "DONE";
pub const ABORTED: &str = "ABORTED";
pub const INTERRUPTED: &str = "INTERRUPTED";
/// `# <time> STARTING cpu`, and so on for the other words of an event.
pub const STARTING: &str = "STARTING";
pub const RELEASING: &str = "RELEASING";
pub const APPLYING: &str = "APPLYING";
pub const END: &str = "END";
/// `# <time> SKIPPING ram: <reason>`: the phase was not run, and the test went on.
pub const SKIPPED: &str = "SKIPPING";
/// `# <time> LOAD ram: <how much>`.
pub const AMOUNT: &str = "LOAD";

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Phase {
    pub name: &'static str,
    pub seconds: u32,
    /// Whether every CPU thread is loaded.
    pub cpu: bool,
    /// Share of the time the GPU is busy, 0 to 1.
    pub gpu: f32,
    /// Switches the load on and off every 5 s.
    pub toggles: bool,
    /// Whether part of the free RAM is filled and read back.
    pub ram: bool,
    /// Whether a temporary file is written and read back.
    pub ssd: bool,
}

impl Phase {
    /// No load at all.
    pub const IDLE: Self = Self { name: "", seconds: 0, cpu: false, gpu: 0.0, toggles: false, ram: false, ssd: false };
}

const fn phase(name: &'static str, seconds: u32, cpu: bool, gpu: f32, toggles: bool) -> Phase {
    Phase { name, seconds, cpu, gpu, toggles, ..Phase::IDLE }
}

/// New phases go after the older ones, which keep the same conditions and stay comparable.
pub const PHASES: [Phase; 10] = [
    phase("idle", 30, false, 0.0, false),
    phase("cpu", 120, true, 0.0, false),
    phase("pause", 20, false, 0.0, false),
    phase("gpu-50%", 60, false, 0.5, false),
    phase("gpu-100%", 180, false, 1.0, false),
    phase("cpu+gpu", 600, true, 1.0, false),
    phase("bursts", 120, true, 1.0, true),
    Phase { name: "ram", seconds: 120, ram: true, ..Phase::IDLE },
    Phase { name: "ssd", seconds: 120, ssd: true, ..Phase::IDLE },
    phase("cooldown", 60, false, 0.0, false),
];

/// `20261228-154442` in `log-20261228-154442.csv`.
pub fn id_of(file_name: &str) -> Option<&str> {
    let id = file_name.strip_prefix("log-")?.strip_suffix(".csv")?;
    is_id(id).then_some(id)
}

pub fn is_id(id: &str) -> bool {
    id.len() == 15 && id.bytes().enumerate().all(|(i, b)| if i == 8 { b == b'-' } else { b.is_ascii_digit() })
}

pub fn file_name(id: &str) -> String {
    format!("log-{id}.csv")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_cannot_leave_the_directory() {
        assert_eq!(id_of("log-20261228-154442.csv"), Some("20261228-154442"));
        for bad in ["log-../../etc/pas.csv", "log-20261228_154442.csv", "x.csv", "log-é0261228-15444.csv"] {
            assert_eq!(id_of(bad), None, "{bad}");
        }
    }
}
