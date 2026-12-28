//! SSD load generator: writes a file without a name, at a fixed pace, and spends the rest of the time reading it back.
//!
//! The file never has a name (`O_TMPFILE`), so nothing is left behind: the filesystem frees the space when the process
//! ends for any reason, and after a power cut when it is mounted again.
use crate::children::exit;
use std::{
    ffi::c_int,
    fs::{File, OpenOptions},
    io,
    os::{
        fd::AsRawFd,
        unix::fs::{FileExt, OpenOptionsExt},
    },
    path::Path,
    sync::Arc,
    thread,
    time::{Duration, Instant},
};

const MIB: u64 = 1 << 20;
const GIB: u64 = 1 << 30;
pub const BLOCK: u64 = MIB;
/// Size of the file. It is the most space the test ever takes.
pub const FILE: u64 = 2 * GIB;
/// The most one test writes. Consumer drives are rated for hundreds of terabytes.
pub const BUDGET: u64 = 16 * GIB;
/// The load lets go of the file if other programs leave less than this.
const FLOOR: u64 = 5 * GIB;
const THREADS: u64 = 2;
const PAGE: usize = 4096;
const ODD: u64 = 0x9E37_79B9_7F4A_7C15;

/// Whether the file fits, leaving 10% of the disk and at least 10 GiB free.
pub fn fits(total: u64, available: u64) -> bool {
    available >= FILE + (total / 10).max(10 * GIB)
}

/// Size and space available to the user in the filesystem of `file`, in bytes.
pub fn space(file: &File) -> io::Result<(u64, u64)> {
    // SAFETY: a zeroed statvfs is valid, the descriptor is open and the pointer lives through the call.
    unsafe {
        let mut s: libc::statvfs = std::mem::zeroed();
        if libc::fstatvfs(file.as_raw_fd(), &mut s) != 0 {
            return Err(io::Error::last_os_error());
        }
        Ok((s.f_blocks * s.f_frsize, s.f_bavail * s.f_frsize))
    }
}

/// A file without a name in the filesystem of `dir`, read and written without the page cache.
pub fn scratch(dir: &Path) -> io::Result<File> {
    let file = OpenOptions::new()
        .read(true)
        .write(true)
        .mode(0o600)
        .custom_flags(libc::O_TMPFILE | libc::O_DIRECT)
        .open(dir)?;
    // On btrfs, checksums and compression would bring the page cache back, and each rewrite would take new space.
    // Other filesystems refuse the flag and do not need it.
    const NO_COW: c_int = 0x0080_0000;
    let mut flags: c_int = 0;
    // SAFETY: both calls take a pointer to an int that lives through them.
    unsafe {
        if libc::ioctl(file.as_raw_fd(), libc::FS_IOC_GETFLAGS, &mut flags) == 0 {
            flags |= NO_COW;
            libc::ioctl(file.as_raw_fd(), libc::FS_IOC_SETFLAGS, &flags);
        }
    }
    Ok(file)
}

/// Loads the SSD that holds `dir` until the process is killed. The writes are spread over `seconds`.
pub fn burn_ssd(dir: &Path, seconds: u64) -> anyhow::Result<()> {
    let file = Arc::new(scratch(dir)?);
    let start = Instant::now();
    for t in 0..THREADS {
        let mut part = Part::new(Arc::clone(&file), t * FILE / THREADS, FILE / THREADS, BUDGET / THREADS);
        thread::Builder::new().name("phlegethon-ssd".into()).spawn(move || {
            loop {
                if let Err(fault) = part.step(start.elapsed().as_secs_f64() / seconds as f64) {
                    fault.exit();
                }
            }
        })?;
    }
    loop {
        if space(&file)?.1 < FLOOR {
            Fault::Full.exit();
        }
        thread::sleep(Duration::from_millis(500));
    }
}

#[derive(Debug)]
enum Fault {
    Mismatch,
    Full,
    Io(io::Error),
}

impl From<io::Error> for Fault {
    fn from(e: io::Error) -> Self {
        if e.kind() == io::ErrorKind::StorageFull { Self::Full } else { Self::Io(e) }
    }
}

impl Fault {
    fn exit(self) -> ! {
        let (text, code) = match self {
            Self::Mismatch => ("dado diferente do gravado".into(), exit::SSD_MISMATCH),
            Self::Full => ("pouco espaço livre".into(), exit::SSD_FULL),
            Self::Io(e) => (e.to_string(), exit::SSD_ERROR),
        };
        eprintln!("carga do SSD: {text}");
        std::process::exit(code)
    }
}

/// Memory aligned as `O_DIRECT` requires.
#[repr(C, align(4096))]
#[derive(Clone)]
struct Page([u64; PAGE / 8]);

/// The range of the file that one thread owns.
struct Part {
    file: Arc<File>,
    start: u64,
    /// How many times each block was written. Its contents depend on it, so an old block does not pass for a new one.
    versions: Vec<u64>,
    written: u64,
    budget: u64,
    next_write: usize,
    next_read: usize,
    buffer: Vec<Page>,
}

impl Part {
    fn new(file: Arc<File>, start: u64, size: u64, budget: u64) -> Self {
        let buffer = vec![Page([0; PAGE / 8]); BLOCK as usize / PAGE];
        let versions = vec![0; (size / BLOCK) as usize];
        Self { file, start, versions, written: 0, budget, next_write: 0, next_read: 0, buffer }
    }

    /// Writes one block or reads one back. `progress` goes from 0 to 1 over the phase, and the writes follow it.
    fn step(&mut self, progress: f64) -> Result<(), Fault> {
        let size = self.versions.len() as u64 * BLOCK;
        // The file is filled first, as fast as the drive takes it: there is nothing to read before that.
        let due = size + ((self.budget - size) as f64 * progress.clamp(0.0, 1.0)) as u64;
        if self.written + BLOCK <= due {
            let block = self.next_write;
            self.next_write = (block + 1) % self.versions.len();
            self.versions[block] += 1;
            let (key, offset) = (self.key(block), self.offset(block));
            for (i, w) in (key..).zip(self.buffer.iter_mut().flat_map(|p| &mut p.0)) {
                *w = scramble(i);
            }
            self.written += BLOCK;
            self.file.write_all_at(bytes(&mut self.buffer), offset)?;
        } else {
            let block = self.next_read;
            self.next_read = (block + 1) % self.versions.len();
            let (key, offset) = (self.key(block), self.offset(block));
            self.file.read_exact_at(bytes(&mut self.buffer), offset)?;
            let words = self.buffer.iter().flat_map(|p| &p.0);
            if (key..).zip(words).fold(0, |wrong, (i, w)| wrong | (w ^ scramble(i))) != 0 {
                return Err(Fault::Mismatch);
            }
        }
        Ok(())
    }

    fn offset(&self, block: usize) -> u64 {
        self.start + block as u64 * BLOCK
    }

    fn key(&self, block: usize) -> u64 {
        self.versions[block] << 40 | self.offset(block)
    }
}

/// Looks random to a controller that compresses.
fn scramble(i: u64) -> u64 {
    let x = i.wrapping_mul(ODD);
    x ^ x >> 29
}

fn bytes(pages: &mut [Page]) -> &mut [u8] {
    // SAFETY: a page is plain integers without padding, and the slice borrows the same memory exclusively.
    unsafe { std::slice::from_raw_parts_mut(pages.as_mut_ptr().cast(), size_of_val(pages)) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn it_never_starts_on_a_disk_that_is_nearly_full() {
        assert!(fits(900 * GIB, 92 * GIB) && !fits(900 * GIB, 91 * GIB));
        assert!(fits(40 * GIB, 12 * GIB) && !fits(40 * GIB, 11 * GIB));
    }

    #[test]
    fn it_writes_only_the_budget_leaves_no_file_and_notices_a_wrong_byte() {
        let dir = tempfile::tempdir().unwrap();
        let file = Arc::new(scratch(dir.path()).unwrap());
        let (size, budget) = (4 * BLOCK, 10 * BLOCK);
        let mut part = Part::new(Arc::clone(&file), 0, size, budget);
        for _ in 0..8 {
            part.step(0.0).unwrap();
        }
        assert_eq!(part.written, size, "at the start it only fills the file");
        for i in 0..100 {
            part.step(f64::from(i) / 50.0).unwrap();
        }
        assert_eq!(part.written, budget);
        assert_eq!(file.metadata().unwrap().len(), size);
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0, "the file has no name");

        let mut page = vec![Page([0; PAGE / 8])];
        file.read_exact_at(bytes(&mut page), 2 * BLOCK).unwrap();
        page[0].0[7] ^= 1;
        file.write_all_at(bytes(&mut page), 2 * BLOCK).unwrap();
        assert!((0..4).any(|_| matches!(part.step(1.0), Err(Fault::Mismatch))));
    }
}
