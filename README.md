<p align="center">
  <img src="assets/banner.svg" alt="Phlegethon: your PC's temperatures, kept day after day. Sessions by app and a staged load test, compared over time." width="100%">
</p>

# Phlegethon

[![CI](https://github.com/The-Hades-Organization/Phlegethon/actions/workflows/ci.yml/badge.svg)](https://github.com/The-Hades-Organization/Phlegethon/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Rust 1.96+](https://img.shields.io/badge/rust-1.96%2B-orange.svg)

**English** · [Português (Brasil)](README.pt-BR.md)

Phlegethon keeps a health record of a Linux PC. It measures CPU, GPU, SSD and memory from boot to shutdown, groups the readings by day and by app, runs a load test in steps, and shows what got better or worse since another day.

It is for someone who changed a cooler, cleaned the case or had a freeze in the middle of a game, and wants to know from measurements whether the machine is healthier. Everything stays on your machine.

[Website](https://phlegethon-hades.vercel.app/) · [Architecture](docs/architecture.md) · [Data](docs/data.md) · [Load test](docs/load-test.md) · [Changelog](CHANGELOG.md)

> [!NOTE]
> There is no release yet: you [build it from source](#install). The panel and the messages are in Brazilian Portuguese only. Read the [limits](#limits) before you rely on it.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/panel-dark.png">
    <img src="assets/panel-light.png" alt="The panel with a simulated week: the summary of the period, the peaks against the limits, and one row for each day with games, tests, unexpected stops and what got better or worse." width="100%">
  </picture>
</p>

If this tool is useful to you, consider leaving a ⭐: it helps other people find it.

## What it does

- **Records all day.** A small user service takes a reading every 5 seconds, or every 2 under load. Under load each reading goes to disk at once, so the history reaches the moment of a freeze.
- **Groups by day and by app.** Each app gets the minutes it was in focus, on Hyprland. Each Steam game that is open gets its own numbers, with the minutes in focus apart from the ones in the background.
- **Compares what is comparable.** Idle with idle, and a game with itself. The measured difference and the one without the change in outdoor temperature appear side by side.
- **Tests under load.** CPU, GPU, RAM and SSD, in ten phases and 24 minutes, with temperature cut-offs, a watchdog and a log that survives a power cut.
- **Exports what is on screen.** Each tab saves its report as PDF, CSV or JSON, with the filters in use.
- **Says what it does not know.** A log without an end is shown as a freeze or a loss of power, never with a cause. Simulated data always carries a label.

## Install

You need Linux with systemd, Git, a C compiler, Rust 1.96 or newer and [Bun](https://bun.sh). GPU readings need an NVIDIA card, and the load test also needs OpenCL.

```sh
git clone https://github.com/The-Hades-Organization/Phlegethon.git
cd Phlegethon
(cd ui && bun install --frozen-lockfile && bun run build)
cargo build --release --locked
./target/release/phlegethon sensors    # what it can read on this machine
./target/release/phlegethon install
```

`install` does not need root. It copies the binary to `~/.local/bin`, adds a menu entry and an icon, and starts the collector now and at every login. To collect from boot, before you log in, run `loginctl enable-linger`.

## Quick start

```sh
phlegethon open      # the panel, in the browser; also in the menu
phlegethon demo      # a simulated week: open http://127.0.0.1:8766/?demo=1
phlegethon test      # the load test; read docs/load-test.md first
```

To compare days with the outdoor temperature in mind, set your location in `~/.config/phlegethon/config.toml` and restart the services. [data.md](docs/data.md#configuration) has every key:

```toml
[location]
city = "Lisbon"
latitude = 38.7
longitude = -9.1
timezone = "Europe/Lisbon"
```

## Commands

| Command | What it does |
|---|---|
| `phlegethon collect` | Records until stopped. The service runs this |
| `phlegethon serve` | Serves the panel on `127.0.0.1:8766` |
| `phlegethon open [--test]` | Starts the panel and opens it, or goes to the confirmation of the load test |
| `phlegethon test [--validate]` | Runs the load test, or 8 seconds of light load to check the sensors |
| `phlegethon sensors` | Prints one reading of each sensor |
| `phlegethon demo` | Generates the simulated week |
| `phlegethon install` | Installs or updates it in your home |

## Your data

The history shows which programs you use and when. It stays in `~/.local/share/phlegethon`, and the panel answers only on your machine. Window titles and visited sites are never recorded, and `[focus] enabled = false` turns off the record of apps in focus. The one thing that uses the network is the outdoor temperature, from [Open-Meteo](https://open-meteo.com/), and only if you set a location. [data.md](docs/data.md) lists every reading.

## Limits

- **It does not find the cause.** It shows when and at what temperature a machine stopped. Whether that was the power supply, a cable or a driver is for you to find out.
- **Passing the test is a good sign, not a guarantee.** The load is moderate, so that tests from different months can be compared. A game can demand more.
- **Outdoor temperature is not the temperature of the room**, so the discounted difference is a hint.
- **Used on one machine so far**: AMD Ryzen with integrated graphics, NVIDIA card, NVMe SSD, CachyOS. On other hardware a sensor may be missing; it then shows as missing, not as zero.
- **GPU readings are for NVIDIA only.** On a machine without one, the CPU, the SSD and the memory are still recorded, but the load test does not run.
- **Kernel errors need access to the system journal.** If your user cannot read it, none is recorded. For the GPU, only messages from the NVIDIA driver are looked for.
- **No voltages.** Consumer boards rarely expose reliable ones on Linux, so a power supply problem appears only by its effects.
- **Apps in focus need Hyprland.** On another desktop, only Steam games are told apart, because they are detected by process. Games from other launchers count only while in focus. Comparing the same game between days uses the minutes in focus, so it needs Hyprland too.

## Documentation

| Page | Covers |
|---|---|
| [Architecture](docs/architecture.md) | Crates, decisions, the local API |
| [Data](docs/data.md) | What is recorded, where, how much it takes, configuration |
| [Load test](docs/load-test.md) | Phases, cut-offs, how to read a result |
| [Exporting](docs/export.md) | PDF, CSV and JSON reports, and their fields |

## Contributing

Issues and pull requests are welcome in English or Brazilian Portuguese. Read [CONTRIBUTING.md](CONTRIBUTING.md) first. CI runs:

```sh
(cd ui && bun install --frozen-lockfile && bun run check && bun run test && bun run build)
cargo fmt --all --check
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo test --workspace --locked
```

## Security and license

Report vulnerabilities in private, as [SECURITY.md](SECURITY.md) says. Never describe one in a public issue.

Phlegethon is released under the [MIT License](LICENSE). The animated components of the panel come from React Bits and keep their own license: see [THIRD-PARTY.md](THIRD-PARTY.md).
