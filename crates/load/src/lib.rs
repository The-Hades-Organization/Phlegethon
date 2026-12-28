//! Staged load test. It heats the hardware on purpose, so every way of losing control of the load ends the load.
//!
//! - Cut-offs on every reading: CPU and SSD at the limit, GPU above it, or a hardware power brake.
//! - A CPU, SSD or GPU sensor that is missing refuses to start, and one that fails midway aborts. The GPU cut-offs
//!   come from NVML, so a machine without an NVIDIA card cannot run the test.
//! - A generator that dies aborts. A watchdog thread kills the load if the loop is stuck for 15 s.
//! - The generators die with the runner (`PR_SET_PDEATHSIG`), and SIGINT, SIGTERM and SIGHUP release the load.
//! - The RAM load leaves 2 GiB and 10% of the RAM free, and gives memory back if other programs need it.
//! - The SSD load has a fixed size and a fixed total of writes, in a file without a name that cannot be left behind.
//! - One test at a time, by `flock`.
mod burn;
mod children;
mod clock;
mod disk;
mod gpu;
mod lock;
mod log;
mod memory;
mod room;
mod runner;
mod signals;
#[cfg(test)]
mod tests;
mod watchdog;

pub use burn::burn_cpu;
pub use disk::burn_ssd;
pub use gpu::burn_gpu;
pub use lock::is_running;
pub use memory::burn_ram;

use phlegethon_core::{config::Config, paths::DataDir};
use phlegethon_sensors::{Machine, Source};
use std::{path::PathBuf, time::Duration};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Options {
    /// Short check: 8 s with one CPU thread and the GPU at 10%.
    pub validate: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Outcome {
    pub log: PathBuf,
    pub end: End,
    pub peaks: Peaks,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum End {
    Done,
    /// The reason, in Portuguese, as the log has it.
    Aborted(String),
    Interrupted,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Peaks {
    pub cpu_c: i64,
    pub gpu_c: i64,
    pub gpu_w: f64,
}

/// Runs the whole test on the calling thread. `Err` means it did not start, or that the log could not be finished.
///
/// The generators are this same executable, called with the hidden subcommands `burn-*`.
pub fn run(data: &DataDir, config: &Config, options: Options) -> anyhow::Result<Outcome> {
    let mut machine = Machine::default();
    machine.read();
    let room = room::Host { dir: data.root().into(), drive: machine.drive().map(Into::into) };
    runner::run(
        data,
        config.limits.effective(),
        runner::Rig {
            source: &mut machine,
            launcher: &children::OwnExecutable,
            clock: &clock::System::default(),
            room: &room,
            plan: if options.validate { runner::Plan::validation() } else { runner::Plan::full() },
            max_silence: Duration::from_secs(15),
        },
    )
}
