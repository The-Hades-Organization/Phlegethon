//! The panel alone, without the rest of the binary: `cargo run -p phlegethon-server --example panel -- 8767`.
//! It cannot start a load test.
use phlegethon_core::{
    config::Config,
    paths::{DataDir, config_file},
};

fn main() -> anyhow::Result<()> {
    let port = std::env::args().nth(1).map_or(Ok(0), |p| p.parse())?;
    let options = phlegethon_server::Options { port, allow_test: false };
    phlegethon_server::run(&DataDir::from_env(), &Config::load(&config_file())?, options)
}
