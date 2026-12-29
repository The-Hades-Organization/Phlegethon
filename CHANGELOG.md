# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Before 1.0.0, a minor version can break compatibility.

## [Unreleased]

First version, not released yet.

### Added

- Collector of CPU, GPU, SSD and memory readings, as a user service, with per-minute summaries and a size cap.
- Sessions by app: Steam games by process, and other apps by the window in focus, on Hyprland.
- Load test of CPU, GPU, RAM and SSD in ten phases, with temperature cut-offs, a watchdog and a log that survives a power cut.
- Local panel with days, comparisons, load tests and live readings.
- Reports of each tab in PDF, CSV and JSON, with the filters in use.
- Animated background for each tab, and a switch that turns motion off.
- Kernel errors on the page of the day, on its timeline, in the list of days and in the reports, with the repeats of a message grouped.
- Simulated week, to see the panel without a history.
- Power source of laptops, in the history, the tests and the reports. Idle time, apps and tests are compared only on the same source, a test in which it changed gets no conclusion, and the panel and the terminal warn before a test on battery. Nothing changes on a machine without a battery.

### Changed

- The history has a schema version. The collector upgrades an older one when it starts.

### Fixed

- The power limit of the GPU is read again with each reading and kept over time, in the history and in the log of the tests. Each peak is judged by the limit in force at that moment, and an unknown limit gives no verdict.
- PCIe errors that the link corrected by itself are no longer recorded as serious kernel errors. Rows recorded before stay.
- Steam games in other library folders, or in the Flatpak version of Steam, show their names.
- The first day appears when its first minute ends, instead of up to five minutes later.
- GPU load is detected on graphics cards limited to less than 90 W, and high power on them no longer counts as idle.
