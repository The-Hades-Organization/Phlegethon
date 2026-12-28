//! SIGINT, SIGTERM and SIGHUP become a flag. The loop ends on it, and the watchdog releases the load on it even if the
//! loop is stuck.
use std::{
    io,
    sync::atomic::{AtomicBool, Ordering::SeqCst},
};

const SIGNALS: [libc::c_int; 3] = [libc::SIGINT, libc::SIGTERM, libc::SIGHUP];
static PENDING: AtomicBool = AtomicBool::new(false);

pub fn pending() -> bool {
    PENDING.load(SeqCst)
}

extern "C" fn on_signal(_: libc::c_int) {
    PENDING.store(true, SeqCst);
}

/// Puts the previous handlers back when dropped.
pub struct Guard(Vec<(libc::c_int, libc::sigaction)>);

pub fn install() -> io::Result<Guard> {
    PENDING.store(false, SeqCst);
    let mut guard = Guard(Vec::new());
    for signal in SIGNALS {
        // SAFETY: a zeroed sigaction is valid, and the handler only stores to an atomic, which is signal-safe.
        let previous = unsafe {
            let (mut new, mut old): (libc::sigaction, libc::sigaction) = std::mem::zeroed();
            new.sa_sigaction = on_signal as extern "C" fn(libc::c_int) as libc::sighandler_t;
            new.sa_flags = libc::SA_RESTART;
            libc::sigemptyset(&mut new.sa_mask);
            if libc::sigaction(signal, &new, &mut old) != 0 {
                return Err(io::Error::last_os_error());
            }
            old
        };
        guard.0.push((signal, previous));
    }
    Ok(guard)
}

impl Drop for Guard {
    fn drop(&mut self) {
        for (signal, previous) in &self.0 {
            // SAFETY: `previous` was filled in by sigaction for this same signal.
            unsafe { libc::sigaction(*signal, previous, std::ptr::null_mut()) };
        }
    }
}
