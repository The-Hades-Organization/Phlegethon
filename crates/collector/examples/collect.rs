//! Runs the collector on `PHLEGETHON_DATA`, or generates the simulated week there with `demo`.
use phlegethon_collector::{demo, run};
use phlegethon_core::{config::Config, paths};

fn main() -> anyhow::Result<()> {
    let data = paths::DataDir::from_env();
    if std::env::args().nth(1).as_deref() == Some("demo") {
        return demo::generate(&data);
    }
    run(&data, &Config::load(&paths::config_file())?)
}
