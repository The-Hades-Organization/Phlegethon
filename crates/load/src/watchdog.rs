//! Kills the load when the loop stops giving signs of life, or when a signal arrives and the loop is stuck.
//!
//! It shares no lock with the loop: the children arrive through a channel, as pidfds of its own, and the rest is
//! atomics. A sensor read or an fsync that never returns cannot hold it back.
use crate::signals;
use anyhow::ensure;
use std::{
    io,
    os::fd::{AsRawFd, OwnedFd},
    sync::{
        Arc,
        atomic::{AtomicBool, AtomicU64, Ordering::SeqCst},
        mpsc::{Receiver, Sender, channel},
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};

const POLL: Duration = Duration::from_millis(100);

struct Shared {
    start: Instant,
    beat_ms: AtomicU64,
    fired: AtomicBool,
    stop: AtomicBool,
}

pub struct Watchdog {
    shared: Arc<Shared>,
    children: Sender<OwnedFd>,
    thread: Option<JoinHandle<()>>,
}

impl Watchdog {
    pub fn start(max_silence: Duration) -> io::Result<Self> {
        let shared = Arc::new(Shared {
            start: Instant::now(),
            beat_ms: AtomicU64::new(0),
            fired: AtomicBool::new(false),
            stop: AtomicBool::new(false),
        });
        let (children, inbox) = channel();
        let theirs = Arc::clone(&shared);
        let thread =
            thread::Builder::new().name("watchdog".into()).spawn(move || watch(&theirs, &inbox, max_silence))?;
        Ok(Self { shared, children, thread: Some(thread) })
    }

    pub fn beat(&self) {
        self.shared.beat_ms.store(self.shared.millis(), SeqCst);
    }

    /// Once true it stays true, and every child handed over later is killed too.
    pub fn fired(&self) -> bool {
        self.shared.fired.load(SeqCst)
    }

    pub fn alive(&self) -> bool {
        self.thread.as_ref().is_some_and(|t| !t.is_finished())
    }

    pub fn watch(&self, child: OwnedFd) -> anyhow::Result<()> {
        ensure!(self.children.send(child).is_ok(), "o vigia parou");
        Ok(())
    }
}

impl Drop for Watchdog {
    fn drop(&mut self) {
        self.shared.stop.store(true, SeqCst);
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}

impl Shared {
    fn millis(&self) -> u64 {
        u64::try_from(self.start.elapsed().as_millis()).unwrap_or(u64::MAX)
    }
}

fn watch(shared: &Shared, inbox: &Receiver<OwnedFd>, max_silence: Duration) {
    let mut children = Vec::new();
    while !shared.stop.load(SeqCst) {
        thread::sleep(POLL);
        children.extend(inbox.try_iter());
        // The beat is read first: one that lands in between must not make the difference negative.
        let beat = shared.beat_ms.load(SeqCst);
        if u128::from(shared.millis().saturating_sub(beat)) > max_silence.as_millis() {
            shared.fired.store(true, SeqCst);
        }
        if shared.fired.load(SeqCst) || signals::pending() {
            children.iter().for_each(kill);
        }
    }
}

fn kill(child: &OwnedFd) {
    // SAFETY: a valid pidfd, a signal number, no siginfo and no flags. A child already gone is only an ESRCH.
    unsafe {
        libc::syscall(
            libc::SYS_pidfd_send_signal,
            child.as_raw_fd(),
            libc::SIGKILL,
            std::ptr::null::<libc::siginfo_t>(),
            0,
        )
    };
}
