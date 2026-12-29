//! `phlegethon`: one binary for the collector, the panel and the load test.
mod install;
mod open;

use anyhow::{Result, bail};
use clap::{Parser, Subcommand};
use phlegethon_core::{config::Config, paths, paths::DataDir, power::PowerSource};
use std::{
    io::IsTerminal,
    path::{Path, PathBuf},
    process::ExitCode,
};

#[derive(Parser)]
#[command(name = "phlegethon", version, about = "Local health record for a Linux PC")]
struct Cli {
    #[command(subcommand)]
    command: Command,
}

#[derive(Subcommand)]
enum Command {
    /// Record the sensors until stopped. This is what the user service runs
    Collect,
    /// Serve the panel and its API on 127.0.0.1
    Serve {
        /// Port, instead of the one in the config
        #[arg(long)]
        port: Option<u16>,
        /// Let the panel start and stop the load test
        #[arg(long)]
        allow_test: bool,
    },
    /// Start the panel service and open it in the browser
    Open {
        /// Go straight to the confirmation of the load test. It never starts by itself
        #[arg(long)]
        test: bool,
    },
    /// Run the load test: about 24 minutes of heavy load on the CPU, GPU, RAM and SSD
    Test {
        /// Only 8 seconds of light load, to check the sensors and the cut-offs
        #[arg(long)]
        validate: bool,
        /// Do not ask before starting
        #[arg(long)]
        yes: bool,
    },
    /// Generate a simulated week, shown by the panel at `/?demo=1`
    Demo,
    /// Print one reading of each sensor
    Sensors,
    /// Install the binary, the user services, the menu entry and the icon in your home
    Install,
    #[command(hide = true)]
    BurnCpu { threads: usize },
    #[command(hide = true)]
    BurnGpu { duty: f32 },
    #[command(hide = true)]
    BurnRam { bytes: u64 },
    #[command(hide = true)]
    BurnSsd { dir: PathBuf, seconds: u64 },
}

fn main() -> ExitCode {
    match run(Cli::parse().command) {
        Ok(code) => code,
        Err(e) => {
            eprintln!("phlegethon: {e:#}");
            ExitCode::FAILURE
        }
    }
}

fn run(command: Command) -> Result<ExitCode> {
    // The generators take no config: the test that starts them already checked it.
    match &command {
        Command::BurnCpu { threads } => phlegethon_load::burn_cpu(*threads),
        Command::BurnGpu { duty } => return phlegethon_load::burn_gpu(*duty).map(|()| ExitCode::SUCCESS),
        Command::BurnRam { bytes } => return phlegethon_load::burn_ram(*bytes).map(|()| ExitCode::SUCCESS),
        Command::BurnSsd { dir, seconds } => {
            return phlegethon_load::burn_ssd(dir, *seconds).map(|()| ExitCode::SUCCESS);
        }
        _ => {}
    }
    let (data, config) = (DataDir::from_env(), Config::load(&paths::config_file())?);
    match command {
        Command::Collect => phlegethon_collector::run(&data, &config)?,
        Command::Serve { port, allow_test } => {
            let options = phlegethon_server::Options { port: port.unwrap_or(config.panel.port), allow_test };
            phlegethon_server::run(&data, &config, options)?;
        }
        Command::Open { test } => open::run(config.panel.port, test)?,
        Command::Test { validate, yes } => {
            // Also without a question to answer: the comparison is what suffers, and the person may want to stop.
            if phlegethon_sensors::power_source(Path::new("/sys")) == Some(PowerSource::Battery) {
                println!("{ON_BATTERY}");
            }
            if !validate && !yes {
                confirm()?;
            }
            return test(&data, &config, validate);
        }
        Command::Demo => {
            phlegethon_collector::demo::generate(&data)?;
            println!("Semana simulada em {}. Abra o painel com ?demo=1.", data.demo().root().display());
        }
        Command::Sensors => sensors(),
        Command::Install => install::run()?,
        Command::BurnCpu { .. } | Command::BurnGpu { .. } | Command::BurnRam { .. } | Command::BurnSsd { .. } => {
            unreachable!("handled above")
        }
    }
    Ok(ExitCode::SUCCESS)
}

const ON_BATTERY: &str = "Atenção: a máquina está na bateria. Nela os limites de CPU e GPU costumam ser menores, e o \
                          resultado só pode ser comparado com outros testes na bateria. O teste também gasta muita carga: \
                          prefira ligar na tomada antes.";

/// The panel starts the test without a terminal and has its own confirmation, so only a person at a prompt is asked.
fn confirm() -> Result<()> {
    if !std::io::stdin().is_terminal() {
        return Ok(());
    }
    println!(
        "O teste força CPU, GPU, RAM e SSD por cerca de 24 minutos. Feche jogos, salve o que estiver aberto e fique por perto."
    );
    println!("Digite \"sim\" para começar:");
    let mut answer = String::new();
    std::io::stdin().read_line(&mut answer)?;
    if answer.trim().eq_ignore_ascii_case("sim") { Ok(()) } else { bail!("teste não iniciado") }
}

fn test(data: &DataDir, config: &Config, validate: bool) -> Result<ExitCode> {
    let outcome = phlegethon_load::run(data, config, phlegethon_load::Options { validate })?;
    Ok(if matches!(outcome.end, phlegethon_load::End::Done) { ExitCode::SUCCESS } else { ExitCode::from(2) })
}

fn sensors() {
    use phlegethon_sensors::{Machine, Source};
    let mut machine = Machine::default();
    machine.read();
    std::thread::sleep(std::time::Duration::from_secs(1)); // use and disk rates compare two readings
    let r = machine.read();
    let show = |name: &str, value: Option<f64>, unit: &str| match value {
        Some(v) => println!("{name:<12}{v:>8.1} {unit}"),
        None => println!("{name:<12}{:>8} sem leitura", "-"),
    };
    let int = |v: Option<i64>| v.map(|v| v as f64);
    show("CPU", r.cpu_c, "°C");
    show("Uso da CPU", r.cpu_use, "%");
    show("APU", r.apu_w, "W");
    show("GPU", int(r.gpu.map(|g| g.temp_c)), "°C");
    show("Uso da GPU", int(r.gpu.and_then(|g| g.use_pct)), "%");
    show("Placa", r.gpu.and_then(|g| g.power_w), "W");
    show("Limite", r.gpu.and_then(|g| g.power_limit_w), "W");
    show("SSD", r.ssd_c, "°C");
    show("RAM", int(r.ram_mb), "MB");
    let source = match r.power_source {
        Some(PowerSource::NotApplicable) => "não se aplica (sem bateria)",
        Some(PowerSource::Ac) => "tomada",
        Some(PowerSource::Battery) => "bateria",
        None => "sem leitura",
    };
    println!("{:<12}{source}", "Energia");
}

#[cfg(test)]
mod tests {
    use super::*;
    use clap::CommandFactory;

    #[test]
    fn the_command_line_is_consistent_and_hides_the_generators() {
        Cli::command().debug_assert();
        let help = Cli::command().render_long_help().to_string();
        assert!(help.contains("collect") && !help.contains("burn"), "{help}");
    }
}
