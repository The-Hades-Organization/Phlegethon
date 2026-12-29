//! RAM load generator: fills part of the free memory, then keeps reading it back and writing its complement.
use crate::children::exit;
use std::{
    fs,
    sync::atomic::{AtomicU64, Ordering::SeqCst},
    thread,
    time::Duration,
};

pub const MIB: u64 = 1 << 20;
pub const GIB: u64 = 1 << 30;
/// Bigger than any CPU cache, so that the reads reach the RAM, and small enough to give back quickly.
pub const CHUNK: u64 = 64 * MIB;
/// Left for the system and the open programs, whatever the size of the RAM.
pub const RESERVE: u64 = 2 * GIB;
const SMALLEST: u64 = 512 * MIB;
/// A few threads fill the memory bus. The count is fixed so that machines and months can be compared.
const THREADS: u64 = 4;
const POLL: Duration = Duration::from_millis(100);
/// Spreads consecutive numbers over all the bits.
pub const ODD: u64 = 0x9E37_79B9_7F4A_7C15;

/// How much to load: what is available now, minus the reserve and 10% of the whole RAM.
pub fn amount(total: u64, available: u64) -> Result<u64, String> {
    let free = available.saturating_sub(RESERVE + total / 10);
    let whole = free / CHUNK * CHUNK;
    if whole < SMALLEST {
        return Err(format!(
            "só há {} de RAM livres, e o teste deixa {} de folga",
            gigabytes(available),
            gigabytes(RESERVE + total / 10)
        ));
    }
    Ok(whole)
}

/// `3,4 GB`.
pub fn gigabytes(bytes: u64) -> String {
    format!("{:.1} GB", bytes as f64 / GIB as f64).replace('.', ",")
}

/// `MemTotal` and `MemAvailable`, in bytes.
pub fn meminfo() -> Option<(u64, u64)> {
    parse(&fs::read_to_string("/proc/meminfo").ok()?)
}

fn parse(text: &str) -> Option<(u64, u64)> {
    let kb = |key: &str| -> Option<u64> {
        text.lines().find_map(|l| l.strip_prefix(key))?.split(' ').rev().nth(1)?.parse().ok()
    };
    Some((kb("MemTotal:")? * 1024, kb("MemAvailable:")? * 1024))
}

/// Chunks to give back when the available memory falls below the reserve. A little more than what is missing, so that
/// it does not happen again right away.
fn excess(available: u64) -> u64 {
    if available >= RESERVE { 0 } else { (RESERVE - available).div_ceil(CHUNK) + 4 }
}

/// Loads up to `bytes` until the process is killed. Memory given back under pressure is not taken again.
pub fn burn_ram(bytes: u64) -> anyhow::Result<()> {
    // If the memory runs out anyway, this process is the one the kernel must pick.
    fs::write("/proc/self/oom_score_adj", "1000")?;
    let chunks = bytes / CHUNK;
    let give_back: &'static AtomicU64 = Box::leak(Box::default());
    for t in 0..THREADS {
        let mine = chunks / THREADS + u64::from(t < chunks % THREADS);
        thread::Builder::new().name("phlegethon-ram".into()).spawn(move || worker(t, mine, give_back))?;
    }
    loop {
        // Without this reading there is no way to know when to give memory back.
        let Some((_, available)) = meminfo() else { anyhow::bail!("sem leitura da RAM disponível") };
        give_back.store(excess(available), SeqCst);
        thread::sleep(POLL);
    }
}

fn worker(thread: u64, chunks: u64, give_back: &AtomicU64) {
    let mut held: Vec<Chunk> = Vec::new();
    for n in 0..chunks {
        if meminfo().is_none_or(|(_, available)| available < RESERVE + CHUNK) {
            break;
        }
        let Some(chunk) = Chunk::new((thread << 32 | n) << 24) else { break };
        held.push(chunk);
    }
    loop {
        let mut i = 0;
        while i < held.len() {
            if give_back.fetch_update(SeqCst, SeqCst, |n| n.checked_sub(1)).is_ok() {
                held.swap_remove(i);
                continue;
            }
            if !held[i].check_and_flip() {
                eprintln!("a RAM devolveu um dado diferente do gravado");
                std::process::exit(exit::RAM_MISMATCH);
            }
            i += 1;
        }
        if held.is_empty() {
            thread::sleep(POLL);
        }
    }
}

struct Chunk {
    words: Vec<u64>,
    /// Makes the contents of every chunk different, so that a wrong address also shows.
    base: u64,
    flip: u64,
}

impl Chunk {
    fn new(base: u64) -> Option<Self> {
        Self::with(base, (CHUNK / 8) as usize)
    }

    fn with(base: u64, len: usize) -> Option<Self> {
        let mut words = Vec::new();
        words.try_reserve_exact(len).ok()?;
        words.extend((0..len as u64).map(|i| (base + i).wrapping_mul(ODD)));
        Some(Self { words, base, flip: 0 })
    }

    /// Every bit is read back as 0 and as 1, on alternate passes.
    fn check_and_flip(&mut self) -> bool {
        let mut wrong = 0;
        for (i, w) in (self.base..).zip(&mut self.words) {
            let expected = i.wrapping_mul(ODD) ^ self.flip;
            wrong |= *w ^ expected;
            *w = !expected;
        }
        self.flip = !self.flip;
        std::hint::black_box(&mut self.words);
        wrong == 0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn it_leaves_the_reserve_and_a_tenth_of_the_ram() {
        for (total, available) in [(16 * GIB, 7 * GIB), (16 * GIB, 15 * GIB), (64 * GIB, 60 * GIB), (8 * GIB, 5 * GIB)]
        {
            let load = amount(total, available).unwrap();
            assert!(available - load >= RESERVE + total / 10, "{total} {available} {load}");
            assert!(available - load < RESERVE + total / 10 + CHUNK, "it uses the rest");
        }
        for (total, available) in [(16 * GIB, 4 * GIB), (16 * GIB, 0), (4 * GIB, 2 * GIB)] {
            assert!(amount(total, available).is_err(), "{total} {available}");
        }
    }

    #[test]
    fn pressure_gives_memory_back() {
        assert_eq!((excess(RESERVE), excess(RESERVE + 1)), (0, 0));
        assert_eq!(excess(RESERVE - 1), 5);
        assert!(excess(0) * CHUNK > RESERVE);
    }

    #[test]
    fn reads_meminfo() {
        let text = "MemTotal:       15739140 kB\nMemFree:         100 kB\nMemAvailable:    7246848 kB\n";
        assert_eq!(parse(text), Some((15_739_140 * 1024, 7_246_848 * 1024)));
        assert_eq!(parse("MemTotal: 1 kB\n"), None);
        assert!(meminfo().is_some());
    }

    #[test]
    fn one_wrong_bit_is_noticed_in_either_pass() {
        let mut c = Chunk::with(7 << 24, 4096).unwrap();
        assert!((0..4).all(|_| c.check_and_flip()));
        c.words[4000] ^= 1 << 40;
        assert!(!c.check_and_flip());
        assert!(c.check_and_flip(), "the pass that notices also repairs");
        c.words[1] ^= 1;
        assert!(!c.check_and_flip());
    }
}
