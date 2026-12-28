//! The load-test log: a CSV that survives a power cut, because every line is synced before the next one.
//!
//! The words in the file are Portuguese and are part of the format: old logs must stay readable.

pub const HEADER: &str = "hora,fase,cpu_C,nvme_C,gpu_C,gpu_W,gpu_uso,power_brake,apu_W";
/// First word of the last line, `# CONCLUIDO | ...`. A log without one stopped with the machine.
pub const DONE: &str = "CONCLUIDO";
pub const ABORTED: &str = "ABORTADO";
pub const INTERRUPTED: &str = "INTERROMPIDO";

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
}

const fn phase(name: &'static str, seconds: u32, cpu: bool, gpu: f32, toggles: bool) -> Phase {
    Phase { name, seconds, cpu, gpu, toggles }
}

pub const PHASES: [Phase; 8] = [
    phase("repouso", 30, false, 0.0, false),
    phase("cpu", 120, true, 0.0, false),
    phase("pausa", 20, false, 0.0, false),
    phase("gpu-50%", 60, false, 0.5, false),
    phase("gpu-100%", 180, false, 1.0, false),
    phase("cpu+gpu", 600, true, 1.0, false),
    phase("picos", 120, true, 1.0, true),
    phase("resfriamento", 60, false, 0.0, false),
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
