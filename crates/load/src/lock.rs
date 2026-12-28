//! One load test at a time. The kernel drops the `flock` with the process, so a crash never leaves it held.
use anyhow::{Context, bail};
use phlegethon_core::paths::DataDir;
use std::{
    fs::{self, File, OpenOptions, TryLockError},
    io::Write,
    thread,
    time::{Duration, Instant},
};

/// How long to insist on a taken lock before refusing.
const PATIENCE: Duration = Duration::from_secs(1);

/// Held for the whole test. The file has the PID of the runner while the lock is held. It is never deleted: two tests
/// could then lock two different files.
pub struct TestLock(File);

impl TestLock {
    pub fn acquire(data: &DataDir) -> anyhow::Result<Self> {
        let path = data.test_lock();
        fs::create_dir_all(data.root()).with_context(|| data.root().display().to_string())?;
        let file = OpenOptions::new()
            .create(true)
            .truncate(false)
            .write(true)
            .open(&path)
            .with_context(|| path.display().to_string())?;
        // The panel takes the lock for an instant on every query, so one refusal is not yet another test.
        let start = Instant::now();
        loop {
            match file.try_lock() {
                Ok(()) => break,
                Err(TryLockError::WouldBlock) if start.elapsed() < PATIENCE => thread::sleep(Duration::from_millis(20)),
                Err(TryLockError::WouldBlock) => bail!("já existe um teste de carga em andamento"),
                Err(TryLockError::Error(e)) => return Err(e).with_context(|| path.display().to_string()),
            }
        }
        file.set_len(0)?;
        (&file).write_all(format!("{}\n", std::process::id()).as_bytes())?;
        Ok(Self(file))
    }
}

impl Drop for TestLock {
    fn drop(&mut self) {
        let _ = self.0.set_len(0);
        // Closing alone is not enough while another thread is between fork and exec with a copy of the descriptor.
        let _ = self.0.unlock();
    }
}

/// Whether a load test holds the lock, whoever started it. This is for display: `run` makes its own check.
pub fn is_running(data: &DataDir) -> bool {
    File::open(data.test_lock()).is_ok_and(|f| matches!(f.try_lock_shared(), Err(TryLockError::WouldBlock)))
}
