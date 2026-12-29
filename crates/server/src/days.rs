//! The continuous history, grouped by local day. Opens the collector's database read-only.
mod kernel;

use crate::{
    Source,
    judge::{Change, GpuPower, gpu_power, max, mean, round, tenth},
    power::{Power, comparable},
};
use anyhow::Context;
use kernel::KernelError;
use phlegethon_core::{
    db::{self, PEAKS, open_reader},
    legacy, time,
};
use rusqlite::{Connection, OptionalExtension, types::ValueRef};
use serde::{
    Serialize, Serializer,
    ser::{SerializeMap, SerializeSeq},
};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    os::unix::fs::MetadataExt,
    sync::{Arc, PoisonError},
};

/// The history is still in the format of an earlier version.
#[derive(Debug)]
pub enum Migrating {
    Real,
    Simulated,
}

impl std::fmt::Display for Migrating {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        f.write_str(match self {
            Self::Real => {
                "O histórico está sendo convertido para o formato novo e volta em instantes. Se esta mensagem \
                 continuar, rode: systemctl --user restart phlegethon-collector"
            }
            Self::Simulated => "A semana simulada é de uma versão anterior. Gere de novo com: phlegethon demo",
        })
    }
}

impl std::error::Error for Migrating {}

/// Days in one answer of `/api/days`.
const LIMIT: usize = 400;
/// Minutes in the shared list are referred to by position.
type Index = usize;

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Metric {
    pub mean: f64,
    pub p95: f64,
    pub max: f64,
}

/// Readings of some of the minutes of a program.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Part {
    pub measured: usize,
    pub outdoor: Option<f64>,
    pub cpu: Option<Metric>,
    pub gpu: Option<Metric>,
    pub ssd: Option<Metric>,
    pub gpu_w: Option<Metric>,
}

/// The minutes that may be compared with another day, apart by power source and only with 5 measured minutes or more.
/// In the API, only the sources: the panel needs them to find the days that make a pair.
#[derive(Clone, Debug, Default)]
pub struct Comparable(Vec<(Option<Power>, Part)>);

impl Serialize for Comparable {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.collect_seq(self.0.iter().map(|(power, _)| power))
    }
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Interval {
    pub start: String,
    pub end: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Detection {
    Process,
    Focus,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    pub app: String,
    pub category: Option<String>,
    pub minutes: f64,
    pub focus_minutes: f64,
    pub detection: Detection,
    pub focused: Option<Part>,
    pub background: Option<Part>,
    #[serde(flatten)]
    pub total: Part,
    /// For a game, only the minutes in focus: a day with more background time would look cooler than it was.
    pub comparable: Comparable,
    pub intervals: Vec<Interval>,
    pub focus_intervals: Vec<Interval>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Metrics {
    pub cpu: Option<Metric>,
    pub gpu: Option<Metric>,
    pub ssd: Option<Metric>,
    pub gpu_w: Option<Metric>,
    pub apu_w: Option<Metric>,
    pub cpu_use: Option<Metric>,
    pub gpu_use: Option<Metric>,
    pub ram: Option<Metric>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Idle {
    pub minutes: usize,
    pub outdoor: Option<f64>,
    pub cpu: Option<f64>,
    pub gpu: Option<f64>,
    pub ssd: Option<f64>,
    pub comparable: Comparable,
}

/// Minutes of the day on each power source.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Powered {
    pub ac: usize,
    pub battery: usize,
    /// Without a battery in place.
    pub none: usize,
    /// The source changed within the minute.
    pub changed: usize,
    pub unknown: usize,
}

#[derive(Clone, Debug, Serialize)]
pub struct Above {
    pub cpu80: usize,
    pub gpu80: usize,
    pub ssd70: usize,
    pub ssd83: usize,
}

#[derive(Clone, Debug, Serialize)]
pub struct Outdoor {
    pub mean: f64,
    pub max: f64,
}

#[derive(Clone, Debug, Serialize)]
pub struct Outage {
    pub time: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Day {
    pub date: String,
    pub on_minutes: usize,
    pub metrics: Metrics,
    pub gpu_power: Option<GpuPower>,
    /// `null` on a machine without a battery.
    pub power: Option<Powered>,
    pub idle: Option<Idle>,
    pub minutes_above: Above,
    pub weather: Option<Outdoor>,
    pub usages: Vec<Usage>,
    pub outages: Vec<Outage>,
    pub kernel_errors: Vec<KernelError>,
}

// Positions in `Minute`, in the order of `PEAKS`.
const CPU: usize = 0;
const CPU_USE: usize = 1;
const APU_W: usize = 2;
const GPU: usize = 3;
const GPU_USE: usize = 4;
const GPU_W: usize = 5;
const SSD: usize = 6;
const RAM: usize = 7;

/// Up to this GPU power, a minute may count as idle: 30 W, or a third of the limit of a card that is allowed less than
/// 90 W. For a card limited to 35 W, 30 W is nearly full load. The collector's threshold for load scales the same way.
const IDLE_GPU_W: f64 = 30.0;

fn idle_gpu_w(limit: Option<f64>) -> f64 {
    limit.filter(|w| *w > 0.0).map_or(IDLE_GPU_W, |w| (w / 3.0).min(IDLE_GPU_W))
}

struct Minute {
    ts: i64,
    mean: [Option<f64>; PEAKS.len()],
    peak: [Option<f64>; PEAKS.len()],
    /// Power limit of the GPU at the peak of its power.
    gpu_limit: Option<f64>,
    power: Option<Power>,
}

impl Minute {
    fn highest(&self, column: usize) -> Option<f64> {
        self.peak[column].or(self.mean[column])
    }
}

/// Closed days in memory, so that `/api/days` does not read a year of minutes every time.
#[derive(Default)]
pub struct Closed {
    /// What can still change in the past: boots marked as abrupt later, late kernel events, names of games, the
    /// limit of a small graphics card.
    stamp: String,
    days: BTreeMap<String, Arc<str>>,
    bytes: usize,
}

impl Closed {
    const MAX_BYTES: usize = 6 << 20;

    fn get(&self, stamp: &str, date: &str) -> Option<Arc<str>> {
        self.days.get(date).filter(|_| self.stamp == stamp).cloned()
    }

    fn insert(&mut self, stamp: &str, date: &str, json: Arc<str>) {
        if self.stamp != stamp {
            *self = Self { stamp: stamp.into(), ..Self::default() };
        }
        self.bytes += json.len();
        if let Some(old) = self.days.insert(date.into(), json) {
            self.bytes -= old.len();
        }
        // The oldest day goes first: the answer always goes from old to new, so any other order would evict it all.
        while self.bytes > Self::MAX_BYTES || self.days.len() > LIMIT {
            let Some((_, old)) = self.days.pop_first() else { break };
            self.bytes -= old.len();
        }
    }
}

/// `None` while the collector has not created the database.
fn open(source: &Source) -> anyhow::Result<Option<Connection>> {
    let file = source.data.database();
    if !file.exists() {
        // Only the collector writes, so it is also the one that migrates.
        anyhow::ensure!(source.simulated || !legacy::pending(&source.data), Migrating::Real);
        return Ok(None);
    }
    let db = open_reader(&file).with_context(|| file.display().to_string())?;
    let outdated = if source.simulated { Migrating::Simulated } else { Migrating::Real };
    anyhow::ensure!(!db::outdated(&db)?, outdated);
    Ok(Some(db))
}

/// The last days with at least one measured minute, oldest first. Jumps from day to day through the primary key.
fn dates(source: &Source, db: &Connection) -> anyhow::Result<Vec<String>> {
    let mut before = db.prepare("select max(ts) from minute where ts<?")?;
    let (mut end, mut dates) = (i64::MAX, Vec::new());
    while dates.len() < LIMIT
        && let Some(ts) = before.query_row([end], |r| r.get::<_, Option<i64>>(0))?
    {
        let mut date = time::format(ts, &source.tz);
        date.truncate(10);
        end = time::day_bounds(&date, &source.tz).with_context(|| format!("no such day: {date}"))?.0.min(ts);
        dates.push(date);
    }
    dates.reverse();
    Ok(dates)
}

/// Start and end of a `YYYY-MM-DD` that has measurements.
fn bounds(source: &Source, db: &Connection, date: &str) -> anyhow::Result<Option<(i64, i64)>> {
    let shape = date.len() == 10
        && date.bytes().enumerate().all(|(i, b)| if i == 4 || i == 7 { b == b'-' } else { b.is_ascii_digit() });
    let Some((start, end)) = shape.then(|| time::day_bounds(date, &source.tz)).flatten() else { return Ok(None) };
    let measured: bool =
        db.query_row("select exists(select 1 from minute where ts>=? and ts<?)", [start, end], |r| r.get(0))?;
    Ok(measured.then_some((start, end)))
}

fn metric(minutes: &[Minute], selected: &[Index], column: usize) -> Option<Metric> {
    let mut values: Vec<f64> = selected.iter().filter_map(|&i| minutes[i].mean[column]).collect();
    values.sort_unstable_by(f64::total_cmp);
    let p95 = *values.get(values.len().checked_sub(1)?.min((values.len() as f64 * 0.95) as usize))?;
    let peak = max(selected.iter().filter_map(|&i| minutes[i].highest(column)))?;
    Some(Metric { mean: mean(values)?, p95: tenth(p95), max: tenth(peak) })
}

/// A set that keeps the order of insertion.
#[derive(Default)]
struct Selection {
    order: Vec<Index>,
    known: HashSet<Index>,
}

impl Selection {
    fn insert(&mut self, i: Index) {
        if self.known.insert(i) {
            self.order.push(i);
        }
    }
}

#[derive(Default)]
struct Program {
    name: String,
    category: Option<String>,
    focus_s: i64,
    open_s: i64,
    minutes: Selection,
    focused: Selection,
    intervals: Vec<(i64, i64)>,
    focus_intervals: Vec<(i64, i64)>,
}

/// Programs in the order they first appear, found by name.
#[derive(Default)]
struct Programs {
    list: Vec<Program>,
    by_name: HashMap<String, usize>,
}

impl Programs {
    fn position(&mut self, name: String, category: Option<String>) -> usize {
        *self.by_name.entry(name).or_insert_with_key(|name| {
            self.list.push(Program { name: name.clone(), category, ..Program::default() });
            self.list.len() - 1
        })
    }
}

struct Session {
    start: i64,
    end: i64,
    app: String,
    category: Option<String>,
}

fn sessions(db: &Connection, sql: &str, (start, end): (i64, i64)) -> rusqlite::Result<Vec<Session>> {
    db.prepare(sql)?
        .query_map([start, end], |r| {
            Ok(Session {
                start: r.get::<_, i64>(0)?.max(start),
                end: r.get::<_, i64>(1)?.min(end),
                app: r.get(2)?,
                category: r.get(3)?,
            })
        })?
        .collect()
}

/// Each clock minute a session touches, with how many seconds of it.
fn touched(s: &Session) -> impl Iterator<Item = (i64, i64)> {
    let (start, end) = (s.start, s.end);
    (start.div_euclid(60) * 60..end).step_by(60).map(move |t| (t, end.min(t + 60) - start.max(t)))
}

/// Whether the history shows a battery in this machine.
fn on_battery_machine(db: &Connection) -> rusqlite::Result<bool> {
    db.query_row("select exists(select 1 from minute where power_source>0)", [], |r| r.get(0))
}

fn load(db: &Connection, (start, end): (i64, i64)) -> rusqlite::Result<Vec<Minute>> {
    let battery = on_battery_machine(db)?;
    let columns = PEAKS.map(|c| format!("{c},max_{c}")).join(",");
    db.prepare(&format!("select ts,gpu_limit_w,power_source,{columns} from v_minute where ts>=? and ts<? order by ts"))?
        .query_map([start, end], |r| {
            let mut m = Minute {
                ts: r.get(0)?,
                mean: Default::default(),
                peak: Default::default(),
                gpu_limit: r.get(1)?,
                power: Power::from_code(r.get(2)?).on(battery),
            };
            for i in 0..PEAKS.len() {
                (m.mean[i], m.peak[i]) = (r.get(3 + 2 * i)?, r.get(4 + 2 * i)?);
            }
            Ok(m)
        })?
        .collect()
}

/// The day, and whether its weather is final.
fn build(source: &Source, db: &Connection, date: &str, range: (i64, i64)) -> anyhow::Result<Option<(Day, bool)>> {
    let minutes = load(db, range)?;
    if minutes.is_empty() {
        return Ok(None);
    }
    let by_ts: HashMap<i64, Index> = minutes.iter().enumerate().map(|(i, m)| (m.ts, i)).collect();
    let local = |ts| time::format(ts, &source.tz);

    let mut programs = Programs::default();
    // Seconds in focus per minute. Both levels keep the order in which they appeared.
    let mut focus: Vec<(i64, Vec<(usize, i64)>)> = Vec::new();
    let mut focus_at: HashMap<i64, usize> = HashMap::new();
    let used = sessions(
        db,
        "select u.started,u.ended,coalesce(a.name,u.app),u.category from usage u left join app a on a.class=u.app
         where u.ended>? and u.started<? order by u.started,u.app",
        range,
    )?;
    for s in used {
        let p = programs.position(s.app.clone(), s.category.clone());
        let program = &mut programs.list[p];
        program.focus_s += s.end - s.start;
        match program.intervals.last_mut() {
            // Joins quick window switches.
            Some(last) if s.start - last.1 < 120 => last.1 = last.1.max(s.end),
            _ => program.intervals.push((s.start, s.end)),
        }
        for (t, seconds) in touched(&s) {
            let at = *focus_at.entry(t).or_insert_with(|| {
                focus.push((t, Vec::new()));
                focus.len() - 1
            });
            match focus[at].1.iter_mut().find(|(other, _)| *other == p) {
                Some((_, total)) => *total += seconds,
                None => focus[at].1.push((p, seconds)),
            }
        }
    }
    // The program with most focus in the minute, if it had at least half of it. The first one wins a tie.
    let leader = |shares: &[(usize, i64)]| {
        let best = shares.iter().copied().reduce(|a, b| if b.1 > a.1 { b } else { a })?;
        (best.1 >= 30).then_some(best.0)
    };

    // An open game owns the minute, in focus or not. Without one, it goes to the program in focus.
    let mut playing = HashSet::new();
    let opened = sessions(
        db,
        "select o.started,o.ended,coalesce(a.name,o.app),null from open_app o left join app a on a.class=o.app
         where o.ended>? and o.started<? order by o.started,o.app",
        range,
    )?;
    for s in opened {
        let p = programs.position(s.app.clone(), Some("game".into()));
        let program = &mut programs.list[p];
        if program.open_s == 0 {
            program.focus_intervals = std::mem::take(&mut program.intervals);
        }
        program.open_s += s.end - s.start;
        program.intervals.push((s.start, s.end));
        for (t, seconds) in touched(&s) {
            let Some(&i) = by_ts.get(&t).filter(|_| seconds >= 30) else { continue };
            playing.insert(t);
            program.minutes.insert(i);
            if focus_at.get(&t).and_then(|&at| leader(&focus[at].1)) == Some(p) {
                program.focused.insert(i);
            }
        }
    }
    for (t, shares) in &focus {
        if let (Some(&i), Some(p), false) = (by_ts.get(t), leader(shares), playing.contains(t)) {
            programs.list[p].minutes.insert(i);
        }
    }

    let hour = |ts: i64| ts.div_euclid(3600) * 3600;
    let mut hours: Vec<i64> = minutes.iter().map(|m| hour(m.ts)).collect();
    hours.dedup();
    let (weather, settled) = source.weather.at(&hours);
    let air_at: Vec<(i64, f64)> = hours.into_iter().zip(weather).filter_map(|(h, w)| Some((h, w?.temp))).collect();
    let air_by_hour: HashMap<i64, f64> = air_at.iter().copied().collect();
    let air =
        |selected: &[Index]| mean(selected.iter().filter_map(|&i| air_by_hour.get(&hour(minutes[i].ts)).copied()));

    let part = |selected: &[Index]| Part {
        measured: selected.len(),
        outdoor: air(selected),
        cpu: metric(&minutes, selected, CPU),
        gpu: metric(&minutes, selected, GPU),
        ssd: metric(&minutes, selected, SSD),
        gpu_w: metric(&minutes, selected, GPU_W),
    };
    let some_part = |selected: &[Index]| (!selected.is_empty()).then(|| part(selected));
    let comparable = |selected: &[Index]| {
        let mut sources: Vec<Option<Power>> = Vec::new();
        for power in selected.iter().map(|&i| minutes[i].power).filter(|p| comparable(*p)) {
            if !sources.contains(&power) {
                sources.push(power);
            }
        }
        let of = |power| selected.iter().copied().filter(|&i| minutes[i].power == power).collect::<Vec<Index>>();
        let parts = sources.into_iter().map(|power| (power, of(power))).filter(|(_, own)| own.len() >= 5);
        Comparable(parts.map(|(power, own)| (power, part(&own))).collect())
    };
    let in_local = |list: &[(i64, i64)]| -> Vec<Interval> {
        list.iter().map(|&(a, z)| Interval { start: local(a), end: local(z) }).collect()
    };
    let mut usage: Vec<Usage> = programs
        .list
        .iter()
        .map(|p| {
            let game = p.open_s > 0;
            let behind: Vec<Index> = p.minutes.order.iter().copied().filter(|i| !p.focused.known.contains(i)).collect();
            Usage {
                app: p.name.clone(),
                category: p.category.clone(),
                minutes: round((if game { p.open_s } else { p.focus_s }) as f64 / 60.0),
                focus_minutes: round(p.focus_s as f64 / 60.0),
                detection: if game { Detection::Process } else { Detection::Focus },
                focused: some_part(&p.focused.order).filter(|_| game),
                background: some_part(&behind).filter(|_| game),
                total: part(&p.minutes.order),
                comparable: comparable(if game { &p.focused.order } else { &p.minutes.order }),
                intervals: in_local(&p.intervals),
                focus_intervals: in_local(if game { &p.focus_intervals } else { &p.intervals }),
            }
        })
        .filter(|u| u.minutes > 0.0)
        .collect();
    usage.sort_by(|a, b| b.minutes.total_cmp(&a.minutes));

    let all: Vec<Index> = (0..minutes.len()).collect();
    let quiet: Vec<Index> = all
        .iter()
        .copied()
        .filter(|&i| {
            let m = &minutes[i];
            !playing.contains(&m.ts)
                && m.mean[CPU_USE].is_some_and(|x| x < 10.0)
                && m.mean[GPU_USE].unwrap_or(0.0) < 15.0
                && m.mean[GPU_W].unwrap_or(0.0) < idle_gpu_w(m.gpu_limit)
        })
        .collect();
    let quiet_mean = |column: usize| mean(quiet.iter().filter_map(|&i| minutes[i].mean[column]));
    let above =
        |column: usize, limit: f64| minutes.iter().filter(|m| m.peak[column].is_some_and(|x| x >= limit)).count();
    let whole = |column: usize| metric(&minutes, &all, column);
    let day = Day {
        date: date.into(),
        on_minutes: minutes.len(),
        metrics: Metrics {
            cpu: whole(CPU),
            gpu: whole(GPU),
            ssd: whole(SSD),
            gpu_w: whole(GPU_W),
            apu_w: whole(APU_W),
            cpu_use: whole(CPU_USE),
            gpu_use: whole(GPU_USE),
            ram: whole(RAM),
        },
        gpu_power: gpu_power(minutes.iter().filter_map(|m| Some((m.highest(GPU_W)?, m.gpu_limit)))),
        power: powered(&minutes),
        idle: (quiet.len() >= 5).then(|| Idle {
            minutes: quiet.len(),
            outdoor: air(&quiet),
            cpu: quiet_mean(CPU),
            gpu: quiet_mean(GPU),
            ssd: quiet_mean(SSD),
            comparable: comparable(&quiet),
        }),
        minutes_above: Above {
            cpu80: above(CPU, 80.0),
            gpu80: above(GPU, 80.0),
            ssd70: above(SSD, 70.0),
            ssd83: above(SSD, 83.0),
        },
        weather: mean(air_at.iter().map(|x| x.1))
            .zip(max(air_at.iter().map(|x| x.1)))
            .map(|(mean, max)| Outdoor { mean, max }),
        usages: usage,
        outages: db
            .prepare("select last_seen from boot where ending='abrupt' and last_seen>=? and last_seen<? order by n")?
            .query_map([range.0, range.1], |r| Ok(Outage { time: local(r.get(0)?) }))?
            .collect::<Result<_, _>>()?,
        kernel_errors: kernel::errors(db, range, local)?,
    };
    Ok(Some((day, settled)))
}

fn powered(minutes: &[Minute]) -> Option<Powered> {
    let mut total = Powered::default();
    for m in minutes {
        *match m.power? {
            Power::None => &mut total.none,
            Power::Ac => &mut total.ac,
            Power::Battery => &mut total.battery,
            Power::Changed => &mut total.changed,
            Power::Unknown => &mut total.unknown,
        } += 1;
    }
    Some(total)
}

fn stamp(source: &Source, db: &Connection) -> anyhow::Result<String> {
    let content: String = db.query_row(
        "select (select count(*)||','||total(last_seen) from boot where ending='abrupt')
             ||';'||(select count(*)||','||total(ts) from event)
             ||';'||(select coalesce(group_concat(class||'='||coalesce(name,'')),'') from app)",
        [],
        |r| r.get(0),
    )?;
    // The first battery ever seen changes what the older days can be compared with.
    let battery = on_battery_machine(db)?;
    Ok(format!("{};{battery};{content}", std::fs::metadata(source.data.database())?.ino()))
}

/// The JSON array of `/api/days`.
pub fn list(source: &Source) -> anyhow::Result<String> {
    let Some(db) = open(source)? else { return Ok("[]".into()) };
    let stamp = stamp(source, &db)?;
    let newest: Option<i64> = db.query_row("select max(ts) from minute", [], |r| r.get(0))?;

    let mut days = Vec::new();
    for date in dates(source, &db)? {
        let Some(range) = time::day_bounds(&date, &source.tz) else { continue };
        let known =
            source.closed.as_ref().and_then(|c| c.lock().unwrap_or_else(PoisonError::into_inner).get(&stamp, &date));
        days.push((date, range, known));
    }
    let wanted: Vec<(String, i64)> =
        days.iter().filter(|d| d.2.is_none()).map(|(date, range, ..)| (date.clone(), range.0)).collect();
    source.weather.prefetch(&wanted);

    let mut json = String::from("[");
    for (date, range, known) in days {
        let day = match known {
            Some(day) => day,
            None => {
                let Some((day, settled)) = build(source, &db, &date, range)? else { continue };
                let day: Arc<str> = serde_json::to_string(&day)?.into();
                // Minutes are summarized every 5 min; the margin covers a round that failed and was repeated.
                let ended = newest.is_some_and(|ts| ts >= range.1 + 600);
                if let Some(closed) = source.closed.as_ref().filter(|_| settled && ended) {
                    let mut closed = closed.lock().unwrap_or_else(PoisonError::into_inner);
                    closed.insert(&stamp, &date, day.clone());
                }
                day
            }
        };
        if json.len() > 1 {
            json.push(',');
        }
        json.push_str(&day);
    }
    json.push(']');
    Ok(json)
}

pub fn day(source: &Source, date: &str) -> anyhow::Result<Option<Day>> {
    let Some(db) = open(source)? else { return Ok(None) };
    let Some(range) = bounds(source, &db, date)? else { return Ok(None) };
    Ok(build(source, &db, date, range)?.map(|(day, _)| day))
}

/// Rows of a view as JSON objects, without naming each column here.
pub struct Table {
    columns: Vec<String>,
    rows: Vec<serde_json::Value>,
}

struct Row<'a>(&'a [String], &'a [serde_json::Value]);

impl Serialize for Row<'_> {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let mut map = s.serialize_map(Some(self.0.len()))?;
        for (column, value) in self.0.iter().zip(self.1) {
            map.serialize_entry(column, value)?;
        }
        map.end()
    }
}

impl Serialize for Table {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let mut rows = s.serialize_seq(None)?;
        for row in self.rows.chunks_exact(self.columns.len().max(1)) {
            rows.serialize_element(&Row(&self.columns, row))?;
        }
        rows.end()
    }
}

fn table(db: &Connection, sql: &str, parameters: &[i64]) -> rusqlite::Result<Table> {
    let mut query = db.prepare(sql)?;
    let columns: Vec<String> = query.column_names().map(Into::into).collect();
    let mut table = Table { columns, rows: Vec::new() };
    let mut rows = query.query(rusqlite::params_from_iter(parameters))?;
    while let Some(row) = rows.next()? {
        for i in 0..table.columns.len() {
            table.rows.push(match row.get_ref(i)? {
                ValueRef::Integer(x) => x.into(),
                ValueRef::Real(x) => x.into(),
                ValueRef::Text(x) => String::from_utf8_lossy(x).into(),
                ValueRef::Null | ValueRef::Blob(_) => serde_json::Value::Null,
            });
        }
    }
    Ok(table)
}

#[derive(Serialize)]
pub struct Detail {
    /// Midnight, as a timestamp, so the panel can place `ts` on the day without guessing the time zone.
    start: i64,
    day: Day,
    minutes: Table,
}

/// The day with each of its minutes, for the detailed chart.
pub fn detail(source: &Source, date: &str) -> anyhow::Result<Option<Detail>> {
    let Some(db) = open(source)? else { return Ok(None) };
    let Some((start, end)) = bounds(source, &db, date)? else { return Ok(None) };
    let Some((day, _)) = build(source, &db, date, (start, end))? else { return Ok(None) };
    let minutes = table(&db, "select * from v_minute where ts>=? and ts<? order by ts", &[start, end])?;
    Ok(Some(Detail { start, day, minutes }))
}

/// Whether this machine is known to have a battery. An error while the history is being converted.
pub fn has_battery(source: &Source) -> anyhow::Result<bool> {
    Ok(open(source)?.map(|db| on_battery_machine(&db)).transpose()?.unwrap_or(false))
}

/// Power limit of the GPU in each minute that the collector saw, by timestamp.
pub fn gpu_limits(source: &Source, (start, end): (i64, i64)) -> anyhow::Result<HashMap<i64, f64>> {
    let Some(db) = open(source)? else { return Ok(HashMap::new()) };
    let sql = "select ts,gpu_limit_w from v_minute where ts>=? and ts<=? and gpu_limit_w is not null";
    Ok(db.prepare(sql)?.query_map([start, end], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<Result<_, _>>()?)
}

/// The last raw samples, oldest first. None yet is an empty list: to the panel, `null` is still loading.
pub fn latest(source: &Source) -> anyhow::Result<Table> {
    let Some(db) = open(source)? else { return Ok(Table { columns: Vec::new(), rows: Vec::new() }) };
    let sql = "select * from (select * from v_sample order by ts desc limit 120) order by ts";
    Ok(table(&db, sql, &[])?)
}

/// The game seen open in the last 75 s, if any.
pub fn open_game(source: &Source) -> Option<String> {
    let find = || -> anyhow::Result<Option<String>> {
        let Some(db) = open(source)? else { return Ok(None) };
        let sql = "select coalesce(a.name,o.app) from open_app o left join app a on a.class=o.app where o.ended>?
                   order by o.ended desc limit 1";
        Ok(db.query_row(sql, [time::now() - 75], |r| r.get(0)).optional()?)
    };
    find().unwrap_or(None)
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Item {
    pub kind: &'static str,
    pub name: String,
    pub sensor: &'static str,
    #[serde(flatten)]
    pub change: Change,
    pub minutes: (usize, usize),
    /// The source of both sides. `null` on a machine without a battery.
    pub power: Option<Power>,
}

impl Comparable {
    /// Of the sources that both days have, the one with most minutes on the side that has fewer.
    fn compare(&self, after: &Self, kind: &'static str, name: &str, items: &mut Vec<Item>) {
        let pairs = after.0.iter().filter_map(|(power, b)| {
            let (_, a) = self.0.iter().find(|(other, _)| other == power)?;
            Some((*power, a, b))
        });
        let fewer = |(_, a, b): &(Option<Power>, &Part, &Part)| a.measured.min(b.measured);
        let Some((power, a, b)) = pairs.reduce(|x, y| if fewer(&y) > fewer(&x) { y } else { x }) else { return };
        let air = a.outdoor.zip(b.outdoor).map(|(a, b)| b - a);
        for (sensor, x, y) in [("cpu", &a.cpu, &b.cpu), ("gpu", &a.gpu, &b.gpu), ("ssd", &a.ssd, &b.ssd)] {
            if let (Some(x), Some(y)) = (x, y) {
                items.push(Item {
                    kind,
                    name: name.into(),
                    sensor,
                    change: Change::new(x.mean, y.mean, air),
                    minutes: (a.measured, b.measured),
                    power,
                });
            }
        }
    }
}

/// Only what is fair: idle with idle, and the same program with itself, at least 5 measured minutes on each day and on
/// the same power source.
pub fn compare(a: &Day, b: &Day) -> Vec<Item> {
    let mut items = Vec::new();
    if let (Some(x), Some(y)) = (&a.idle, &b.idle) {
        x.comparable.compare(&y.comparable, "idle", "Sem uso", &mut items);
    }
    for y in &b.usages {
        if let Some(x) = a.usages.iter().find(|x| x.app == y.app) {
            x.comparable.compare(&y.comparable, "app", &y.app, &mut items);
        }
    }
    items
}

#[cfg(test)]
mod tests;
