//! One load test and one collector at a time. The kernel drops a `flock` with its process, so a crash never leaves one
//! held.
use crate::{legacy, paths::DataDir};
use anyhow::{Context, bail};
use std::{
    fs::{self, File, TryLockError},
    io::Write,
    path::Path,
    thread,
    time::{Duration, Instant},
};

/// How long to insist on a taken lock of the load test before refusing.
const PATIENCE: Duration = Duration::from_secs(1);

struct Held(File);

impl Held {
    /// `None` when another process still has it after `patience`.
    fn take(path: &Path, patience: Duration) -> anyhow::Result<Option<Self>> {
        let file = File::options()
            .create(true)
            .truncate(false)
            .write(true)
            .open(path)
            .with_context(|| path.display().to_string())?;
        let start = Instant::now();
        loop {
            match file.try_lock() {
                Ok(()) => return Ok(Some(Self(file))),
                Err(TryLockError::WouldBlock) if start.elapsed() < patience => thread::sleep(Duration::from_millis(20)),
                Err(TryLockError::WouldBlock) => return Ok(None),
                Err(TryLockError::Error(e)) => return Err(e).with_context(|| path.display().to_string()),
            }
        }
    }

    /// Takes `path`, and `old` too if an earlier version left it: its process may still be running.
    fn take_both(path: &Path, old: &Path, patience: Duration) -> anyhow::Result<Option<(Self, Option<Self>)>> {
        let Some(new) = Self::take(path, patience)? else { return Ok(None) };
        if !old.exists() {
            return Ok(Some((new, None)));
        }
        Ok(Self::take(old, patience)?.map(|old| (new, Some(old))))
    }
}

impl Drop for Held {
    fn drop(&mut self) {
        // Closing alone is not enough while another thread is between fork and exec with a copy of the descriptor.
        let _ = self.0.unlock();
    }
}

/// Held for the whole test. The file has the PID of the runner while the lock is held. It is never deleted: two tests
/// could then lock two different files.
pub struct TestLock {
    held: Held,
    _old: Option<Held>,
}

impl TestLock {
    pub fn acquire(data: &DataDir) -> anyhow::Result<Self> {
        fs::create_dir_all(data.root()).with_context(|| data.root().display().to_string())?;
        // The panel takes the lock for an instant on every query, so one refusal is not yet another test.
        let Some((held, old)) = Held::take_both(&data.test_lock(), &legacy::test_lock(data), PATIENCE)? else {
            bail!("já existe um teste de carga em andamento")
        };
        held.0.set_len(0)?;
        (&held.0).write_all(format!("{}\n", std::process::id()).as_bytes())?;
        Ok(Self { held, _old: old })
    }
}

impl Drop for TestLock {
    fn drop(&mut self) {
        let _ = self.held.0.set_len(0);
    }
}

/// Whether a load test holds the lock, whoever started it. For display: a test makes its own check when it starts.
pub fn test_running(data: &DataDir) -> bool {
    // Never creates the file, and releases at once: a test starting right now must find it free.
    [data.test_lock(), legacy::test_lock(data)]
        .iter()
        .any(|path| File::open(path).is_ok_and(|file| matches!(file.try_lock_shared(), Err(TryLockError::WouldBlock))))
}

/// Two collectors on one database would double the samples.
pub struct CollectorLock {
    _held: (Held, Option<Held>),
}

impl CollectorLock {
    pub fn acquire(data: &DataDir) -> anyhow::Result<Self> {
        let path = data.collector_lock();
        match Held::take_both(&path, &legacy::collector_lock(data), Duration::ZERO)? {
            Some(held) => Ok(Self { _held: held }),
            None => bail!("another collector is already using {}", data.root().display()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_test_started_anywhere_is_noticed_without_creating_the_file() {
        let dir = tempfile::tempdir().unwrap();
        let data = DataDir::new(dir.path());
        assert!(!test_running(&data));
        assert!(!data.test_lock().exists());
        let file = File::create(data.test_lock()).unwrap();
        assert!(!test_running(&data));
        file.lock().unwrap();
        assert!(test_running(&data));
        drop(file);
        assert!(!test_running(&data));
    }

    #[test]
    fn a_process_of_an_earlier_version_still_excludes_the_new_one() {
        let dir = tempfile::tempdir().unwrap();
        let data = DataDir::new(dir.path());
        let held = |path| {
            let file = File::create(path).unwrap();
            file.lock().unwrap();
            file
        };
        let (test, collector) = (held(legacy::test_lock(&data)), held(legacy::collector_lock(&data)));
        assert!(test_running(&data));
        assert!(TestLock::acquire(&data).is_err());
        assert!(CollectorLock::acquire(&data).is_err());
        drop((test, collector));
        // And the other way around: the old one finds its own file locked.
        let _locks = (TestLock::acquire(&data).unwrap(), CollectorLock::acquire(&data).unwrap());
        for path in [legacy::test_lock(&data), legacy::collector_lock(&data)] {
            assert!(matches!(File::open(path).unwrap().try_lock(), Err(TryLockError::WouldBlock)));
        }
    }

    #[test]
    fn two_collectors_cannot_share_a_directory() {
        let dir = tempfile::tempdir().unwrap();
        let data = DataDir::new(dir.path());
        let first = CollectorLock::acquire(&data).unwrap();
        assert!(CollectorLock::acquire(&data).err().unwrap().to_string().contains("another collector"));
        drop(first);
        assert!(CollectorLock::acquire(&data).is_ok());
        assert!(!legacy::collector_lock(&data).exists());
    }
}
