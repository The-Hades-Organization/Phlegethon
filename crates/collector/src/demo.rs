//! One SIMULATED week, 22 to 28 December 2026, to show the panel without this machine's data.
//!
//! Everything is made up, the weather included, and the seed is fixed: the same week comes out every time. The story
//! it tells: the CPU cooler gets cleaned on the morning of the 23rd, and the SSD runs hotter from the 27th on.
mod load_test;
mod random;
mod usage;
mod weather;

use jiff::{civil::date, tz::TimeZone};
use load_test::LoadTest;
use phlegethon_core::{
    db::{self, COLUMNS, CONDITIONS, PEAKS, TENTHS},
    legacy,
    paths::DataDir,
    power::PowerSource,
};
use random::Random;
use rusqlite::{Connection, params_from_iter};
use std::{fs, io, path::Path};

const SEED: u64 = 7;
const README: &str = "Dados SIMULADOS para demonstrar o painel. Não são medições desta máquina.\n";

/// Power limit of the simulated card, in W.
const GPU_LIMIT: i64 = 170;

const LOAD_TESTS: [LoadTest; 4] = [
    // The machine goes down in the middle of this one.
    LoadTest { day: 22, hour: 11, minute: 30, cpu: 1.45, gpu: 1.12, ssd: 1.0, cut: Some(560) },
    LoadTest { day: 23, hour: 11, minute: 50, cpu: 1.0, gpu: 1.0, ssd: 1.0, cut: None },
    LoadTest { day: 25, hour: 12, minute: 30, cpu: 0.97, gpu: 1.0, ssd: 1.02, cut: None },
    LoadTest { day: 27, hour: 13, minute: 15, cpu: 1.03, gpu: 1.02, ssd: 1.5, cut: None },
];

/// Made-up kernel errors: day, hour, minute, second and text, which also says that it is simulated. Some repeat with
/// other addresses and ids. The first of these days has an unexpected stop too.
const KERNEL_ERRORS: [(i8, i8, i8, i8, &str); 8] = [
    (
        22,
        14,
        52,
        8,
        "NVRM: Xid (PCI:0000:01:00): 31, pid=4242, name=simulated.exe, Ch 0000000e, MMU Fault: ENGINE GRAPHICS faulted @ 0x1_0a5c2000",
    ),
    (
        22,
        15,
        31,
        40,
        "NVRM: Xid (PCI:0000:01:00): 31, pid=4242, name=simulated.exe, Ch 0000000e, MMU Fault: ENGINE GRAPHICS faulted @ 0x1_3f771000",
    ),
    (
        22,
        15,
        41,
        3,
        "NVRM: Xid (PCI:0000:01:00): 31, pid=4242, name=simulated.exe, Ch 00000016, MMU Fault: ENGINE GRAPHICS faulted @ 0x2_00de4000",
    ),
    (22, 15, 41, 5, "NVRM: Xid (PCI:0000:01:00): 109, pid=4242, name=simulated.exe, Ch 00000016, CTX SWITCH TIMEOUT"),
    (26, 16, 20, 11, "nvme nvme0: I/O 214 QID 7 timeout, aborting (simulated)"),
    (26, 16, 20, 12, "nvme nvme0: I/O 215 QID 7 timeout, aborting (simulated)"),
    (26, 17, 2, 54, "nvme nvme0: I/O 38 QID 2 timeout, aborting (simulated)"),
    (27, 15, 47, 30, "BTRFS error (device nvme0n1p2): simulated checksum error at logical 5819236352"),
];

/// Replaces the simulated week under `data.demo()`. Touches nothing outside it, nor files it did not create.
pub fn generate(data: &DataDir) -> anyhow::Result<()> {
    generate_in(&data.demo(), &TimeZone::system())
}

fn generate_in(demo: &DataDir, tz: &TimeZone) -> anyhow::Result<()> {
    fs::create_dir_all(demo.logs())?;
    fs::create_dir_all(demo.weather())?;
    clear(demo.root(), |f| f.starts_with("history.db"))?;
    clear(&demo.logs(), |f| f.starts_with("log-") && f.ends_with(".csv"))?;
    clear(&demo.weather(), |f| f.ends_with(".json"))?;
    legacy::remove_demo(demo)?;
    fs::write(demo.root().join("README.txt"), README)?;

    weather::write(&demo.weather(), tz)?;
    let mut random = Random::new(SEED);
    let mut db = db::open_writer(&demo.database())?;
    let tx = db.transaction()?;
    let mut week = Week { db: &tx, random: &mut random, tz, boots: 0 };
    usage::write(&mut week)?;
    for test in &LOAD_TESTS {
        test.write(&mut week, &demo.logs())?;
    }
    week.recent_samples()?;
    for (day, hour, minute, second, text) in KERNEL_ERRORS {
        tx.execute("insert into event values(?,'kernel',?)", (timestamp(day, hour, minute, second, tz)?, text))?;
    }
    tx.commit()?;
    Ok(())
}

fn clear(dir: &Path, ours: impl Fn(&str) -> bool) -> io::Result<()> {
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        if entry.file_name().to_str().is_some_and(&ours) {
            fs::remove_file(entry.path())?;
        }
    }
    Ok(())
}

fn timestamp(day: i8, hour: i8, minute: i8, second: i8, tz: &TimeZone) -> anyhow::Result<i64> {
    Ok(date(2026, 12, day).at(hour, minute, second, 0).to_zoned_datetime(tz.clone())?.timestamp().as_second())
}

struct Week<'a> {
    db: &'a Connection,
    random: &'a mut Random,
    tz: &'a TimeZone,
    boots: i64,
}

impl Week<'_> {
    fn boot(&mut self, start: i64, last: i64, crashed: bool) -> rusqlite::Result<()> {
        self.boots += 1;
        let end = if crashed { "abrupt" } else { "clean" };
        self.db
            .prepare_cached("insert into boot values(?,?,?,?,?)")?
            .execute((self.boots, format!("simulated-{}", self.boots), start, last, end))
            .map(|_| ())
    }

    /// Real units in, tenths where the schema wants them.
    fn minute(&self, ts: i64, n: i64, averages: [f64; COLUMNS.len()], peaks: [f64; PEAKS.len()]) -> anyhow::Result<()> {
        let stored = |(column, v): (&&str, f64)| if TENTHS.contains(column) { v * 10.0 } else { v }.round() as i64;
        let values = COLUMNS.iter().zip(averages).chain(PEAKS.iter().zip(peaks)).map(stored);
        let marks = ",?".repeat(COLUMNS.len() + PEAKS.len());
        // The simulated machine is a desktop.
        let (limit, source) = (GPU_LIMIT * 10, PowerSource::NotApplicable.code());
        self.db
            .prepare_cached(&format!("insert or replace into minute values(?,?,?{marks},{limit},{source})"))?
            .execute(params_from_iter([ts, self.boots, n].into_iter().chain(values)))?;
        Ok(())
    }

    /// The last ten minutes again as raw samples every 5 s, for the "now" view.
    fn recent_samples(&self) -> rusqlite::Result<()> {
        let columns = [&COLUMNS[..], &CONDITIONS].concat().join(",");
        self.db.execute(
            &format!(
                "with recursive k(s) as (select 0 union all select s+5 from k where s<55)
                 insert into sample select ts+s, boot, {columns}
                 from (select * from minute order by ts desc limit 10), k"
            ),
            [],
        )?;
        Ok(())
    }
}

#[cfg(test)]
mod tests;
