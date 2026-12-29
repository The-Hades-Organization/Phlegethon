//! Opens the panel: starts its service, waits for the port and hands the address to the browser.
use anyhow::{Context, Result, bail};
use std::{
    net::{Ipv4Addr, TcpStream},
    process::Command,
    thread::sleep,
    time::{Duration, Instant},
};

pub fn run(port: u16, test: bool) -> Result<()> {
    let started = Command::new("systemctl").args(["--user", "start", "phlegethon.service"]).status();
    if !started.is_ok_and(|s| s.success()) {
        return fail("Não foi possível iniciar o painel. Rode: phlegethon install");
    }
    let deadline = Instant::now() + Duration::from_secs(20);
    while TcpStream::connect((Ipv4Addr::LOCALHOST, port)).is_err() {
        if Instant::now() > deadline {
            return fail("O painel não respondeu. Veja: journalctl --user -u phlegethon");
        }
        sleep(Duration::from_millis(100));
    }
    Command::new("xdg-open").arg(address(port, test)).status().context("xdg-open")?;
    Ok(())
}

fn address(port: u16, test: bool) -> String {
    format!("http://127.0.0.1:{port}/{}", if test { "?view=tests&start=1" } else { "" })
}

/// From the menu there is no terminal to read the error in.
fn fail(message: &str) -> Result<()> {
    let _ = Command::new("notify-send").args(["-a", "Phlegethon", "Phlegethon", message]).status();
    bail!("{message}")
}

#[cfg(test)]
mod tests {
    #[test]
    fn the_test_link_only_opens_the_confirmation() {
        assert_eq!(super::address(8766, true), "http://127.0.0.1:8766/?view=tests&start=1");
        assert_eq!(super::address(9000, false), "http://127.0.0.1:9000/");
    }
}
