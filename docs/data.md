# Data

What Phlegethon records, where it keeps it and what leaves the machine.

## What is recorded

| Data | Source | When |
|---|---|---|
| CPU temperature, use and clock, APU power | hwmon, `/proc`, cpufreq | Every 5 s, or 2 s under load |
| GPU temperature, use, power, clock, memory, fan, reasons for a lower clock | NVML | Same |
| SSD temperature, read and write rates | hwmon, `/proc/diskstats` | Same |
| RAM and swap in use | `/proc/meminfo` | Same |
| Boots, and whether each one ended cleanly | Boot id, and whether the collector was told to stop | Each boot |
| Power limit in force on the graphics card | NVML | With each reading: on a laptop it moves with the power source |
| Power source: AC, battery, or no battery in the machine | `/sys/class/power_supply` | With each reading |
| Serious kernel errors (GPU, PCIe, disk, filesystem, memory) | `journalctl -k` | When they appear |
| Steam games that are open: app id, name, start and end | The process that Steam keeps while a game runs, and the manifests in every Steam library folder, Flatpak included | Every 30 s |
| App in focus: window class, category, start and end | Hyprland's event socket | When the focus changes |

Under load means the CPU above 50%, or the GPU above 45 W. For a graphics card limited to less than 90 W, it is half its limit instead of 45 W. In the panel, an idle minute has no Steam game open, the CPU below 10%, the GPU below 15% and below 30 W, or below a third of the limit for those same cards.

Window titles, visited sites, keys and screen content are never recorded. Hyprland sends the title together with the window class, and the collector drops it before anything else sees it.

A window in focus counts as use even if nobody is at the machine. Only a screensaver is left out. After a suspend or a freeze, the time without readings does not count.

A PCIe error that the link corrected by itself is not recorded. Builds from before this rule did record them, and those rows stay in the history.

A boot that did not end cleanly means that the machine froze, lost power, or that the collector was killed. The data does not tell which.

### Kernel errors

The panel shows each error as it was logged, with the first and the last time, and never says what caused it. Repeats of a message count as one error:

- They may differ in memory addresses, process ids, sectors, times and quantities.
- The device, the PCI address, the program, the CPU, the Xid and the status or error code must be the same. When it is not clear, the messages stay apart.
- The count is per second: the same text twice in the same second is recorded once.

A PCIe error that the link corrected by itself is noise, and older builds recorded it. Those rows stay in the database. The panel keeps them folded at the end of the list of the day, and they do not count, mark the day or go on the timeline.

A day without kernel errors means that none was recorded. If your user cannot read the system journal, none ever is.

### Power source

A laptop on battery has lower limits, so it draws and heats less. Phlegethon compares idle time, apps and tests only on the same source:

- **AC** is any supply online: the power adapter, or any of the USB-C ports. If none says so, a battery that is charging does.
- **The batteries of a mouse, a keyboard, a headset or a gamepad do not count**, and neither does a UPS. They do not turn a desktop into a laptop.
- **Without a battery, it does not apply.** On a machine whose history never showed a battery, nothing appears about the source, and the history from before it was recorded is compared as always.
- **Once a battery was seen, the older history is unknown.** It could have been on either source, so it is compared with nothing. It is never taken as AC.
- **A day with both sources** is compared by the minutes on one of them: the one that both days share for longer. The averages of the day itself join all of them.

This follows the documentation of the kernel and was tested with fake `/sys` trees. It was not tested on a real laptop.

## Where it is

Everything is under `~/.local/share/phlegethon`, or `PHLEGETHON_DATA` if you set it:

| Path | Holds |
|---|---|
| `history.db` | SQLite, in WAL mode. Each commit is synced to disk, so a freeze loses seconds, not the session |
| `logs/log-YYYYMMDD-HHMMSS.csv` | One file for each load test |
| `weather/YYYY-MM-DD.json` | Cache of the outdoor temperature |
| `demo/` | The simulated week, with the same layout. It never mixes with the real data |

### Data from an earlier version

Builds from before the current names kept the history in `historico.db`. When the collector starts and finds that file, it migrates a copy of it to `history.db`, checks that every row arrived, and keeps the original as `history.before-migration.db`. That needs free space for one more copy. The panel says that the history is being converted until it is ready. Nothing deletes the original: remove it yourself once the panel shows what you expect.

### Schema versions

`pragma user_version` is the version of the schema, now 1. The collector upgrades an older `history.db` when it starts, in one transaction: if something stops it, the history stays as it was and the next start tries again. Until then the panel says that the history is being converted. A `historico.db` goes through both steps, first the names and then the schema. An older Phlegethon cannot write to an upgraded history.

Version 1 added two columns to `sample` and `minute`:

| Column | Holds |
|---|---|
| `gpu_limit_w` | The power limit in force, in tenths of a watt. In `minute`, the one at the reading with the highest power, so that each peak is judged by the limit of its own moment |
| `power_source` | 0 without a battery in the machine, 1 on AC, 2 on battery. In `minute`, 3 if it changed within the minute, and null unless every reading of the minute has it |

Null means unknown. Version 0 kept one limit for each boot, in the table `gpu_limit`. The upgrade gives that limit to the minutes of the boot and keeps the table as it was. The raw samples that already had a summary stay without it.

## How much it takes

The cap is 1000 MB (`storage.cap_mb`), with no time limit. Above it, the oldest raw samples are deleted. The per-minute summaries stay, and the panel reads those. The estimate for 12 hours a day is 200 to 470 MB a year, depending on how much of it is under load.

The collector itself uses about 0.15% of one CPU core and 33 MB of memory, measured on one machine with a game open. The NVIDIA driver takes some 20 MB of that as soon as a program asks it for a reading.

## What leaves the machine

Nothing, unless you set `[location]`. Then your machine asks [Open-Meteo](https://open-meteo.com/) for the hourly temperature of the coordinates and days that it needs, so Open-Meteo sees those coordinates and your IP address. Round the coordinates if that matters to you: a tenth of a degree is enough.

The panel answers only on `127.0.0.1`.

## Configuration

`~/.config/phlegethon/config.toml`, or `PHLEGETHON_CONFIG`. Every key is optional, and an unknown key is an error:

```toml
[location]                 # without it, no outdoor temperature and no network
city = "Lisbon"
latitude = 38.7
longitude = -9.1
timezone = "Europe/Lisbon"

[limits]                   # load-test cut-offs in °C: you can lower them, never raise them
cpu_c = 90
gpu_c = 90
ssd_c = 80

[storage]
cap_mb = 1000

[panel]
port = 8766

[focus]                    # which app is in focus, by window class
enabled = true
```

Restart the services after a change:

```sh
systemctl --user restart phlegethon-collector phlegethon
```
