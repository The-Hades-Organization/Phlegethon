//! Runs the collector on `PHLEGETHON_DATA`, or with `demo` generates the simulated week there, or with
//! `migrate` only brings the data of an earlier version to the current format.
use phlegethon_collector::{demo, run};
use phlegethon_core::{config::Config, legacy, paths};

fn main() -> anyhow::Result<()> {
    let data = paths::DataDir::from_env();
    match std::env::args().nth(1).as_deref() {
        Some("demo") => demo::generate(&data),
        Some("migrate") => legacy::migrate(&data),
        _ => run(&data, &Config::load(&paths::config_file())?),
    }
}
