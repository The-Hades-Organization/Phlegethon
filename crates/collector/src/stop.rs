//! A stop request that every thread can sleep on.
use std::{
    io::{self, BufRead, BufReader, Read},
    os::fd::{AsRawFd, FromRawFd, OwnedFd, RawFd},
    sync::atomic::{AtomicI32, Ordering},
    time::{Duration, Instant},
};

static SIGNALLED: AtomicI32 = AtomicI32::new(-1);

/// An eventfd that is written once and never read, so it stays readable for all the waiters.
pub struct Stop(OwnedFd);

impl Stop {
    pub fn new() -> io::Result<Self> {
        // SAFETY: eventfd has no preconditions, and a non-negative result is a descriptor that nobody else owns.
        unsafe {
            let fd = libc::eventfd(0, libc::EFD_CLOEXEC | libc::EFD_NONBLOCK);
            if fd < 0 { Err(io::Error::last_os_error()) } else { Ok(Self(OwnedFd::from_raw_fd(fd))) }
        }
    }

    /// Triggered by SIGTERM and SIGINT.
    pub fn on_signals() -> io::Result<Self> {
        extern "C" fn handler(_: libc::c_int) {
            write_one(SIGNALLED.load(Ordering::Relaxed));
        }
        let stop = Self::new()?;
        SIGNALLED.store(stop.0.as_raw_fd(), Ordering::Relaxed);
        for signal in [libc::SIGTERM, libc::SIGINT] {
            // SAFETY: the handler only loads an atomic and calls write, both async-signal-safe. A zeroed sigaction
            // is a valid one, with an empty mask.
            let failed = unsafe {
                let mut action: libc::sigaction = std::mem::zeroed();
                action.sa_sigaction = handler as extern "C" fn(libc::c_int) as libc::sighandler_t;
                action.sa_flags = libc::SA_RESTART;
                libc::sigaction(signal, &action, std::ptr::null_mut()) != 0
            };
            if failed {
                return Err(io::Error::last_os_error());
            }
        }
        Ok(stop)
    }

    pub fn trigger(&self) {
        write_one(self.0.as_raw_fd());
    }

    /// Sleeps for `timeout`, or until the stop. Returns whether it is time to stop.
    pub fn wait(&self, timeout: Duration) -> bool {
        let deadline = Instant::now() + timeout;
        loop {
            let left = deadline.saturating_duration_since(Instant::now());
            // Rounded up: waking just before the deadline would spin.
            let ms = left.as_micros().div_ceil(1000).min(i32::MAX as u128) as i32;
            let mut fd = libc::pollfd { fd: self.0.as_raw_fd(), events: libc::POLLIN, revents: 0 };
            // SAFETY: `fd` is one valid pollfd that outlives the call.
            match unsafe { libc::poll(&mut fd, 1, ms) } {
                0 => return false,
                1.. => return true,
                _ => {} // EINTR: a signal, whose handler may have triggered the stop
            }
        }
    }
}

/// What came out of a stream that is being followed.
pub enum Next {
    Line,
    /// The other side closed it.
    End,
    Stop,
}

impl Stop {
    /// Reads the next line into `line`, without its line break. Unlike `read_until`, the stop interrupts it at any
    /// point, even in the middle of a line.
    pub fn next_line<R: Read + AsRawFd>(&self, from: &mut BufReader<R>, line: &mut Vec<u8>) -> io::Result<Next> {
        line.clear();
        loop {
            if from.buffer().is_empty() && !self.wait_readable(from.get_ref().as_raw_fd()) {
                return Ok(Next::Stop);
            }
            let ready = from.fill_buf()?;
            if ready.is_empty() {
                return Ok(Next::End);
            }
            let end = ready.iter().position(|b| *b == b'\n');
            line.extend_from_slice(&ready[..end.unwrap_or(ready.len())]);
            let used = end.map_or(ready.len(), |e| e + 1);
            from.consume(used);
            if end.is_some() {
                return Ok(Next::Line);
            }
        }
    }

    /// Sleeps until `fd` has something to read, or has closed. False means that the stop came first.
    fn wait_readable(&self, fd: RawFd) -> bool {
        let poll = |fd| libc::pollfd { fd, events: libc::POLLIN, revents: 0 };
        let mut fds = [poll(self.0.as_raw_fd()), poll(fd)];
        loop {
            // SAFETY: `fds` is an array of two valid pollfds that outlives the call.
            if unsafe { libc::poll(fds.as_mut_ptr(), 2, -1) } > 0 {
                return fds[0].revents == 0;
            }
        }
    }
}

impl Drop for Stop {
    fn drop(&mut self) {
        // The handler stays installed; it must not write to a descriptor that something else may reuse.
        let _ = SIGNALLED.compare_exchange(self.0.as_raw_fd(), -1, Ordering::Relaxed, Ordering::Relaxed);
    }
}

fn write_one(fd: i32) {
    let one = 1u64.to_ne_bytes();
    // SAFETY: the buffer is valid for its 8 bytes; on a closed or invalid descriptor write just fails.
    unsafe { libc::write(fd, one.as_ptr().cast(), one.len()) };
}
