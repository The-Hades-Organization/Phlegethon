# Architecture

One binary, `phlegethon`, with a subcommand for each role. The collector and the panel are separate processes: the collector runs all day and stays small, and the panel starts when you open it.

```
sensors ──> collect ──> history.db ──> serve ──> panel in the browser
                                         ▲
sensors ──> test ─────> logs/*.csv ──────┘
```

## Crates

| Crate | Role |
|---|---|
| `crates/core` | What the others have to agree on: file locations, config, database schema, test phases and log format, locks, local time, and `legacy`: the migration of older data |
| `crates/sensors` | hwmon, `/proc`, the power supplies and NVML, read-only and without root. Behind the `Source` trait, so tests use a fake machine |
| `crates/collector` | The continuous collector, the record of the app in focus (Hyprland), the open Steam games, the per-minute summaries, the size cap and the simulated week |
| `crates/load` | The load test, its cut-offs and the CPU and GPU generators |
| `crates/server` | The local API, the comparisons and the embedded panel |
| `crates/cli` | The `phlegethon` binary, the per-user install and the menu entry |
| `ui/` | The panel: React, TypeScript, shadcn/ui and React Bits. `ui/src/lib/types.ts` is the contract with `crates/server` |

## Decisions

- **Old data is migrated once, on a copy.** The collector, which is the only writer, migrates a copy of the old database and gives it the new name when it is complete. A crash in the middle leaves the old one whole. Old load-test logs are never rewritten: the reader understands both vocabularies.
- **The schema has a version.** `crates/core/src/db.rs` upgrades an older history in one transaction, and refuses one from a newer build.
- **A peak is judged by the limit of its own moment.** The power limit of the GPU is stored with each reading and in the log of each test. A peak whose limit is unknown gets no verdict.
- **Not applicable is not unknown.** A machine that never showed a battery has nothing to tell apart, so its older history keeps comparing with the new one. Once a battery was seen, a reading without a source is compared with nothing. `crates/server/src/power.rs` holds the rule.
- **The collector never deletes a summary.** The size cap removes raw samples only, and only those that already became a summary.
- **A missing sensor is null, never zero.** A zero would lower an average and hide the problem.
- **Generators are child processes.** The test can kill them whatever they are doing, and the kernel kills them if the test dies.
- **The verdict is computed on the server**, in one place. The panel only shows it. Below 2 °C of difference, the verdict is "stable".
- **Like is compared with like**: idle with idle, and an app with itself, with at least 5 measured minutes on each side and on the same power source. For games, only the minutes in focus count.

## The API

It listens on `127.0.0.1` only. A request with another host name is refused, so a site that points its own domain to your loopback address gets nothing. Starting and stopping the test needs `POST`, the same origin and the `X-Panel: 1` header, which another site cannot send without the browser asking first. The service that the install creates runs `serve --allow-test`; without that option, the panel cannot start a test.

The test runs in its own systemd unit, `phlegethon-test`, so that restarting the panel does not stop it.
