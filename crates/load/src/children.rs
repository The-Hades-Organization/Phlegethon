//! The load generators, as child processes that cannot outlive the runner.
use crate::watchdog::Watchdog;
use anyhow::Context;
use std::{
    io,
    os::{
        fd::{FromRawFd, OwnedFd},
        unix::process::CommandExt,
    },
    process::{Child, Command, Stdio},
};

/// How to call the generators. The runner adds what ties them to itself.
pub trait Launcher {
    fn cpu(&self, threads: usize) -> Command;
    fn gpu(&self, duty: f32) -> Command;
}

pub struct OwnExecutable;

impl OwnExecutable {
    /// `/proc/self/exe` is the running program even if an update replaced the file during the test.
    fn command(subcommand: &str, value: String) -> Command {
        let mut c = Command::new("/proc/self/exe");
        c.arg0("phlegethon").args([subcommand, &value]);
        c
    }
}

impl Launcher for OwnExecutable {
    fn cpu(&self, threads: usize) -> Command {
        Self::command("burn-cpu", threads.to_string())
    }
    fn gpu(&self, duty: f32) -> Command {
        Self::command("burn-gpu", duty.to_string())
    }
}

/// Stays on the thread that runs the test: `PR_SET_PDEATHSIG` fires when the launching *thread* ends, not the process.
///
/// The generators share the process group of the runner on purpose. Ctrl+Z then stops the load too, instead of leaving
/// it running with nobody reading the sensors.
pub struct Children<'a> {
    list: Vec<Child>,
    watchdog: &'a Watchdog,
}

impl<'a> Children<'a> {
    pub fn new(watchdog: &'a Watchdog) -> Self {
        Self { list: Vec::new(), watchdog }
    }

    pub fn launch(&mut self, mut command: Command) -> anyhow::Result<()> {
        tie_to(&mut command, std::process::id());
        let child = command.stdin(Stdio::null()).spawn().context("um gerador de carga não iniciou")?;
        let pid = child.id();
        // From here on, dropping `self` kills it.
        self.list.push(child);
        self.watchdog.watch(pidfd(pid).context("pidfd_open")?)
    }

    pub fn any_dead(&mut self) -> bool {
        self.list.iter_mut().any(|c| !matches!(c.try_wait(), Ok(None)))
    }

    /// Kills all of them before waiting for any.
    pub fn stop(&mut self) {
        for c in &mut self.list {
            let _ = c.kill();
        }
        for mut c in self.list.drain(..) {
            let _ = c.wait();
        }
    }
}

impl Drop for Children<'_> {
    fn drop(&mut self) {
        self.stop();
    }
}

/// Has the kernel kill the child when the thread that launched it ends.
pub(crate) fn tie_to(command: &mut Command, parent: u32) {
    let hook = move || {
        // SAFETY: prctl and getppid are async-signal-safe and take no pointers here.
        let (set, now) = unsafe { (libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGKILL), libc::getppid()) };
        if set != 0 {
            return Err(io::Error::last_os_error());
        }
        // If the runner died before the prctl, the signal will never come.
        if u32::try_from(now) != Ok(parent) {
            return Err(io::Error::from_raw_os_error(libc::ESRCH));
        }
        Ok(())
    };
    // SAFETY: the hook only makes async-signal-safe calls and does not allocate.
    unsafe { command.pre_exec(hook) };
}

/// Unlike a PID, it can never come to mean another process.
fn pidfd(pid: u32) -> io::Result<OwnedFd> {
    // SAFETY: pidfd_open takes two integers. The child was not waited for yet, so the PID is still its own.
    let fd = unsafe { libc::syscall(libc::SYS_pidfd_open, pid, 0) };
    if fd < 0 {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: the kernel just returned this descriptor and nothing else owns it.
    Ok(unsafe { OwnedFd::from_raw_fd(fd as i32) })
}
