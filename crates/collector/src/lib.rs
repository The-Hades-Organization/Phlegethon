//! Continuous collector: samples the sensors, summarizes them per minute and records what was running.
//!
//! Reads only, needs no root, and is meant to go unnoticed: around 0.1% of one core.
pub mod demo;
mod focus;
mod host;
mod kernel;
mod steam;
mod stop;
mod store;

use anyhow::Context;
use focus::{Change, Hyprland, Tracker};
use host::Host;
use phlegethon_core::{config::Config, legacy, lock::CollectorLock, paths::DataDir, time};
use phlegethon_sensors::{Machine, Reading, Source};
use std::{
    path::Path,
    sync::mpsc::{Receiver, channel},
    time::{Duration, Instant},
};
use stop::Stop;
use store::{Sample, Store};

const STEP: Duration = Duration::from_secs(5);
const STEP_LOADED: Duration = Duration::from_secs(2);
const FLUSH_EVERY: Duration = Duration::from_secs(15);
const GAMES_EVERY: Duration = Duration::from_secs(30);
const UPKEEP_EVERY: Duration = Duration::from_secs(300);

/// Collects until SIGTERM or SIGINT, then writes what is pending and marks the boot as cleanly ended.
pub fn run(data: &DataDir, config: &Config) -> anyhow::Result<()> {
    std::fs::create_dir_all(data.root()).with_context(|| format!("creating {}", data.root().display()))?;
    let _lock = CollectorLock::acquire(data)?;
    let stop = Stop::on_signals()?;
    legacy::migrate(data)?;
    let database = data.database();
    let mut collector = Collector::open(&database, Host::real(), config.storage.cap_mb)?;
    let mut machine = Machine::default();
    let (changes, focus) = channel();
    collector.focus = Some(focus);
    let hyprland = config.focus.enabled.then(Hyprland::real);
    std::thread::scope(|threads| {
        // Whatever ends the loop must also end the watchers, or the scope would never return.
        threads.spawn(|| kernel::watch(&database, &stop));
        if let Some(hyprland) = &hyprland {
            threads.spawn(|| focus::watch(hyprland, &changes, &stop));
        }
        let result = collector.collect(&mut machine, &stop);
        stop.trigger();
        result
    })
}

/// Runs a periodic task: right away the first time, then once per interval.
struct Every {
    interval: Duration,
    last: Option<Instant>,
}

impl Every {
    const fn new(interval: Duration) -> Self {
        Self { interval, last: None }
    }
    fn due(&self, now: Instant) -> bool {
        self.last.is_none_or(|t| now.duration_since(t) >= self.interval)
    }
}

struct Collector {
    store: Store,
    host: Host,
    /// Focus changes, when something is watching them.
    focus: Option<Receiver<Change>>,
    tracker: Tracker,
    names: steam::Names,
    cap_mb: u32,
    loaded: bool,
    flush: Every,
    games: Every,
    upkeep: Every,
    first_minute: FirstMinute,
}

/// The first upkeep of a run finds none of its minutes complete, and the next one may be 5 min away. This asks for one
/// as soon as the first minute is over, so that a new day does not take that long to appear.
#[derive(Clone, Copy, PartialEq)]
enum FirstMinute {
    NotStarted,
    Measuring(i64),
    Summarized,
}

impl FirstMinute {
    const fn is_over(self, ts: i64) -> bool {
        matches!(self, Self::Measuring(minute) if ts.div_euclid(60) > minute)
    }
}

impl Collector {
    fn open(database: &Path, host: Host, cap_mb: u32) -> anyhow::Result<Self> {
        let now = time::now();
        let store = Store::open(database, &host.boot_id()?, host.boot_time(now)?, now)
            .with_context(|| format!("opening {}", database.display()))?;
        let tracker = Tracker::new(store.last_focus()?, now);
        Ok(Self {
            store,
            host,
            focus: None,
            tracker,
            names: steam::Names::default(),
            cap_mb,
            loaded: false,
            flush: Every::new(FLUSH_EVERY),
            games: Every::new(GAMES_EVERY),
            upkeep: Every::new(UPKEEP_EVERY),
            first_minute: FirstMinute::NotStarted,
        })
    }

    fn collect(&mut self, source: &mut dyn Source, stop: &Stop) -> anyhow::Result<()> {
        source.read(); // the reference point for the rates
        let mut next = Instant::now() + Duration::from_secs(1);
        while !stop.wait(next.saturating_duration_since(Instant::now())) {
            let now = Instant::now();
            next = (next + if self.loaded { STEP_LOADED } else { STEP }).max(now + Duration::from_secs(1));
            if let Err(e) = self.tick(&source.read(), time::now(), now) {
                eprintln!("database: {e}");
            }
        }
        let now = time::now();
        self.follow_focus(now);
        self.store.close(now, &mut self.tracker).context("writing the last samples")
    }

    fn follow_focus(&mut self, ts: i64) {
        for change in self.focus.iter().flat_map(Receiver::try_iter) {
            self.tracker.change(change);
        }
        self.tracker.advance(ts);
    }

    /// A failure keeps the queue and leaves each task due, so the next tick tries again.
    fn tick(&mut self, reading: &Reading, ts: i64, now: Instant) -> rusqlite::Result<()> {
        self.store.push(Sample::new(ts, reading));
        self.follow_focus(ts);
        self.loaded = is_loaded(reading);
        if self.first_minute == FirstMinute::NotStarted {
            self.first_minute = FirstMinute::Measuring(ts.div_euclid(60));
        }
        let first_minute_over = self.first_minute.is_over(ts);
        let upkeep = first_minute_over || self.upkeep.due(now);
        // A minute is summarized only once, so its last samples must be in the database before that.
        if self.loaded || upkeep || self.flush.due(now) {
            self.store.flush(ts, &mut self.tracker)?;
            self.flush.last = Some(now);
        }
        if self.games.due(now) {
            self.games.last = Some(now);
            self.store.games(&self.host.games(ts), ts)?;
        }
        if upkeep {
            self.upkeep.last = Some(now);
            if first_minute_over {
                self.first_minute = FirstMinute::Summarized;
            }
            self.upkeep(ts, reading);
        }
        Ok(())
    }

    /// The tasks do not depend on each other: a failure in one must not stop the others.
    fn upkeep(&mut self, ts: i64, reading: &Reading) {
        let report = |task: &str, result: rusqlite::Result<()>| {
            if let Err(e) = result {
                eprintln!("{task}: {e}");
            }
        };
        report("summary", self.store.summarize(ts, self.cap_mb));
        if let Some(watts) = reading.gpu.and_then(|g| g.power_limit_w) {
            report("GPU limit", self.store.gpu_limit(watts));
        }
        let saved = self.store.names(&self.names.changed(&self.host.steam));
        if saved.is_err() {
            self.names.forget();
        }
        report("game names", saved);
    }
}

/// Under load the machine is most likely to go down, so samples get closer and are written at once.
fn is_loaded(r: &Reading) -> bool {
    let gpu = r.gpu.is_some_and(|g| g.power_w.is_some_and(|w| w > gpu_loaded_w(g.power_limit_w)));
    gpu || r.cpu_use.is_some_and(|p| p > 50.0)
}

/// 45 W, or half the limit of a card that is allowed less than 90 W: a small laptop card never gets to 45 W.
fn gpu_loaded_w(limit: Option<f64>) -> f64 {
    limit.filter(|w| *w > 0.0).map_or(45.0, |w| (w / 2.0).min(45.0))
}

#[cfg(test)]
mod tests;
