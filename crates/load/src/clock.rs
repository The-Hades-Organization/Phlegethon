//! The time the phases are measured with. The watchdog does not use it: it always runs on real time.
use phlegethon_core::time;
use std::{
    thread,
    time::{Duration, Instant},
};

pub trait Clock {
    /// Monotonic, from an arbitrary start.
    fn elapsed(&self) -> Duration;
    /// Unix seconds.
    fn wall(&self) -> i64;
    fn sleep(&self, time: Duration);
}

pub struct System(Instant);

impl Default for System {
    fn default() -> Self {
        Self(Instant::now())
    }
}

impl Clock for System {
    fn elapsed(&self) -> Duration {
        self.0.elapsed()
    }
    fn wall(&self) -> i64 {
        time::now()
    }
    fn sleep(&self, time: Duration) {
        thread::sleep(time);
    }
}
