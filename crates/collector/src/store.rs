//! Everything that is written to `history.db`.
use crate::focus::{Tracker, category};
use phlegethon_core::{
    db::{self, COLUMNS, CONDITIONS, PEAKS},
    power::PowerSource,
};
use phlegethon_sensors::Reading;
use rusqlite::{Connection, OptionalExtension, params_from_iter};
use std::{
    collections::{BTreeMap, VecDeque},
    path::Path,
};

/// About one hour at one sample every 5 s, for when the database cannot be written.
const QUEUE: usize = 720;
const DAY: i64 = 86400;
/// The limit at the reading with the most power of the minute: any other would judge the peak by a limit of another
/// moment. If that one was not read, it stays unknown.
const GPU_LIMIT: &str = "(select p.gpu_limit_w from sample p where p.ts>=s.ts/60*60 and p.ts<s.ts/60*60+60
                          order by p.gpu_w desc, p.gpu_limit_w desc limit 1)";

const VALUES: usize = COLUMNS.len() + CONDITIONS.len();

/// One row of `sample`, with the values in the order of `COLUMNS` and then `CONDITIONS`.
#[derive(Clone, Debug, PartialEq)]
pub struct Sample {
    ts: i64,
    values: [Option<i64>; VALUES],
}

impl Sample {
    pub fn new(ts: i64, r: &Reading) -> Self {
        let tenths = |v: Option<f64>| v.map(|v| (v * 10.0).round_ties_even() as i64);
        let g = r.gpu;
        let values = [
            tenths(r.cpu_c),
            tenths(r.cpu_use),
            r.cpu_mhz,
            tenths(r.apu_w),
            g.map(|g| g.temp_c),
            g.and_then(|g| g.use_pct),
            tenths(g.and_then(|g| g.power_w)),
            g.and_then(|g| g.clock_mhz),
            g.and_then(|g| g.mem_mb),
            g.and_then(|g| g.fan_pct),
            g.and_then(|g| g.reasons).map(|b| b as i64),
            tenths(r.ssd_c),
            r.ssd_read_kbs,
            r.ssd_written_kbs,
            r.ram_mb,
            r.swap_mb,
            tenths(g.and_then(|g| g.power_limit_w)),
            r.power_source.map(PowerSource::code),
        ];
        Self { ts, values }
    }
}

pub struct Store {
    db: Connection,
    boot_id: String,
    boot: i64,
    queue: VecDeque<Sample>,
}

impl Store {
    pub fn open(file: &Path, boot_id: &str, boot_time: i64, now: i64) -> rusqlite::Result<Self> {
        let mut db = db::open_writer(file)?;
        let tx = db.transaction()?;
        // A boot that never got its end mark froze, lost power, or lost its collector.
        tx.execute("update boot set ending='abrupt' where ending is null and id<>?", [boot_id])?;
        tx.execute(
            "insert into boot(id,started,last_seen) values(?,?,?) on conflict(id) do update set ending=null",
            (boot_id, boot_time, now),
        )?;
        let boot = tx.query_row("select n from boot where id=?", [boot_id], |r| r.get(0))?;
        tx.commit()?;
        Ok(Self { db, boot_id: boot_id.into(), boot, queue: VecDeque::new() })
    }

    pub fn push(&mut self, sample: Sample) {
        self.queue.push_back(sample);
        if self.queue.len() > QUEUE {
            self.queue.pop_front();
        }
    }

    /// End of the last recorded focus session.
    pub fn last_focus(&self) -> rusqlite::Result<i64> {
        self.db.query_row("select max(ended) from usage", [], |r| r.get(0)).map(|t: Option<i64>| t.unwrap_or(0))
    }

    /// Writes samples and focus sessions and syncs them to disk. On an error nothing is lost: both stay for the next
    /// try. The open session is written too, so a power cut costs seconds of it.
    pub fn flush(&mut self, now: i64, focus: &mut Tracker) -> rusqlite::Result<()> {
        let tx = self.db.transaction()?;
        {
            let marks = ",?".repeat(VALUES);
            let mut insert = tx.prepare_cached(&format!("insert or ignore into sample values(?,?{marks})"))?;
            for s in &self.queue {
                insert.execute(params_from_iter([Some(s.ts), Some(self.boot)].into_iter().chain(s.values)))?;
            }
            let mut session = tx.prepare_cached(
                "insert into usage values(?,?,?,?) on conflict(started,app) do update set ended=max(ended,excluded.ended)",
            )?;
            for s in focus.pending() {
                session.execute((s.start, s.end, &s.app, category(&s.app)))?;
            }
            tx.prepare_cached("update boot set last_seen=? where id=?")?.execute((now, &self.boot_id))?;
        }
        tx.commit()?;
        self.queue.clear();
        focus.written();
        Ok(())
    }

    pub fn games(&mut self, running: &BTreeMap<String, i64>, now: i64) -> rusqlite::Result<()> {
        let tx = self.db.transaction()?;
        for (app, start) in running {
            // The computed start wobbles by a second between readings; keep the session that is already open.
            let known: Option<i64> = tx
                .query_row("select started from open_app where app=? and abs(started-?)<=5", (app, start), |r| r.get(0))
                .optional()?;
            tx.execute(
                "insert into open_app values(?,?,?) on conflict(started,app) do update set ended=excluded.ended",
                (known.unwrap_or(*start), now, app),
            )?;
        }
        tx.commit()
    }

    /// Summarizes the minutes that are over, then enforces the size cap. Only deletes samples that are already in a
    /// summary, and never the last 24 h.
    pub fn summarize(&mut self, now: i64, cap_mb: u32) -> rusqlite::Result<()> {
        let averages = COLUMNS.map(|c| match c {
            "gpu_reasons" => format!("max({c})"),
            _ => format!("cast(round(avg({c})) as integer)"),
        });
        let peaks = PEAKS.map(|c| format!("max({c})"));
        // A minute has a source only if all of its samples do.
        let power_source = format!(
            "case when min(power_source)<>max(power_source) then {}
                  when count(power_source)=count(*) then min(power_source) end",
            PowerSource::CHANGED
        );
        let end = now.div_euclid(60) * 60;
        let tx = self.db.transaction()?;
        let last = |tx: &Connection| {
            tx.query_row("select max(ts) from minute", [], |r| r.get::<_, Option<i64>>(0)).map(|t| t.unwrap_or(-60))
        };
        tx.execute(
            &format!(
                "insert or replace into minute select ts/60*60, max(boot), count(*), {}, {}, {GPU_LIMIT}, {power_source}
                 from sample s where ts>=? and ts<? group by ts/60",
                averages.join(","),
                peaks.join(",")
            ),
            (last(&tx)? + 60, end),
        )?;
        let deletable = last(&tx)?.min(end - DAY);
        while used_bytes(&tx)? > i64::from(cap_mb) * 1_000_000 {
            let oldest: Option<i64> = tx.query_row("select min(ts) from sample", [], |r| r.get(0))?;
            let Some(oldest) = oldest.filter(|t| *t < deletable) else { break };
            tx.execute("delete from sample where ts<?", [deletable.min(oldest + DAY)])?;
        }
        tx.commit()?;
        // Gives pages back a few at a time; the pragma frees one page per step.
        let mut vacuum = self.db.prepare("pragma incremental_vacuum(2000)")?;
        let mut rows = vacuum.query([])?;
        while rows.next()?.is_some() {}
        Ok(())
    }

    pub fn names(&mut self, names: &[(String, String)]) -> rusqlite::Result<()> {
        let tx = self.db.transaction()?;
        for name in names {
            tx.execute(
                "insert into app values(?,?) on conflict(class) do update set name=excluded.name
                 where name is not excluded.name",
                (&name.0, &name.1),
            )?;
        }
        tx.commit()
    }

    /// The boot is only marked as cleanly ended once the last samples are on disk.
    pub fn close(&mut self, now: i64, focus: &mut Tracker) -> rusqlite::Result<()> {
        self.flush(now, focus)?;
        self.summarize(now, u32::MAX)?;
        self.db.execute("update boot set ending='clean' where id=?", [&self.boot_id]).map(|_| ())
    }
}

fn used_bytes(db: &Connection) -> rusqlite::Result<i64> {
    let pragma = |name| db.query_row(&format!("pragma {name}"), [], |r| r.get::<_, i64>(0));
    Ok((pragma("page_count")? - pragma("freelist_count")?) * pragma("page_size")?)
}
