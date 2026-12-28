//! The continuous history, grouped by local day. Opens the collector's database read-only.
use crate::{
    Source,
    judge::{Change, max, mean, round, tenth},
};
use anyhow::Context;
use phlegethon_core::{
    db::{PEAKS, open_reader},
    time,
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

/// Days in one answer of `/api/dias`.
const LIMIT: usize = 400;
/// Minutes in the shared list are referred to by position.
type Index = usize;

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Metric {
    pub media: f64,
    pub p95: f64,
    pub max: f64,
}

/// Readings of some of the minutes of a program.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Part {
    pub medidos: usize,
    pub ar_externo: Option<f64>,
    pub cpu: Option<Metric>,
    pub gpu: Option<Metric>,
    pub ssd: Option<Metric>,
    pub gpu_w: Option<Metric>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Interval {
    pub inicio: String,
    pub fim: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Detection {
    Processo,
    Foco,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    pub app: String,
    pub categoria: Option<String>,
    pub minutos: f64,
    pub minutos_foco: f64,
    pub deteccao: Detection,
    pub em_foco: Option<Part>,
    pub segundo_plano: Option<Part>,
    #[serde(flatten)]
    pub total: Part,
    pub intervalos: Vec<Interval>,
    pub intervalos_foco: Vec<Interval>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Metrics {
    pub cpu: Option<Metric>,
    pub gpu: Option<Metric>,
    pub ssd: Option<Metric>,
    pub gpu_w: Option<Metric>,
    pub apu_w: Option<Metric>,
    pub cpu_uso: Option<Metric>,
    pub gpu_uso: Option<Metric>,
    pub ram: Option<Metric>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Idle {
    pub minutos: usize,
    pub ar_externo: Option<f64>,
    pub cpu: Option<f64>,
    pub gpu: Option<f64>,
    pub ssd: Option<f64>,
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
    pub media: f64,
    pub max: f64,
}

#[derive(Clone, Debug, Serialize)]
pub struct Outage {
    pub hora: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct Event {
    pub hora: String,
    pub tipo: Option<String>,
    pub detalhe: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Day {
    pub data: String,
    pub ligado_min: usize,
    pub metricas: Metrics,
    pub ocioso: Option<Idle>,
    pub minutos_acima: Above,
    pub clima: Option<Outdoor>,
    pub usos: Vec<Usage>,
    pub quedas: Vec<Outage>,
    pub eventos: Vec<Event>,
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

struct Minute {
    ts: i64,
    mean: [Option<f64>; PEAKS.len()],
    peak: [Option<f64>; PEAKS.len()],
}

/// Closed days in memory, so that `/api/dias` does not read a year of minutes every time.
#[derive(Default)]
pub struct Closed {
    /// What can still change in the past: boots marked as abrupt later, late kernel events, names of games.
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
        return Ok(None);
    }
    Ok(Some(open_reader(&file).with_context(|| file.display().to_string())?))
}

/// The last days with at least one measured minute, oldest first. Jumps from day to day through the primary key.
fn dates(source: &Source, db: &Connection) -> anyhow::Result<Vec<String>> {
    let mut before = db.prepare("select max(ts) from minuto where ts<?")?;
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
        db.query_row("select exists(select 1 from minuto where ts>=? and ts<?)", [start, end], |r| r.get(0))?;
    Ok(measured.then_some((start, end)))
}

fn metric(minutes: &[Minute], selected: &[Index], column: usize) -> Option<Metric> {
    let mut values: Vec<f64> = selected.iter().filter_map(|&i| minutes[i].mean[column]).collect();
    values.sort_unstable_by(f64::total_cmp);
    let p95 = *values.get(values.len().checked_sub(1)?.min((values.len() as f64 * 0.95) as usize))?;
    let peak = max(selected.iter().filter_map(|&i| minutes[i].peak[column].or(minutes[i].mean[column])))?;
    Some(Metric { media: mean(values)?, p95: tenth(p95), max: tenth(peak) })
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

fn load(db: &Connection, (start, end): (i64, i64)) -> rusqlite::Result<Vec<Minute>> {
    let columns = PEAKS.map(|c| format!("{c},max_{c}")).join(",");
    db.prepare(&format!("select ts,{columns} from v_minuto where ts>=? and ts<? order by ts"))?
        .query_map([start, end], |r| {
            let mut m = Minute { ts: r.get(0)?, mean: Default::default(), peak: Default::default() };
            for i in 0..PEAKS.len() {
                (m.mean[i], m.peak[i]) = (r.get(1 + 2 * i)?, r.get(2 + 2 * i)?);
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
        "select u.inicio,u.fim,coalesce(a.nome,u.app),u.categoria from uso u left join app a on a.classe=u.app
         where u.fim>? and u.inicio<? order by u.inicio,u.app",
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
    // Databases from before games were tracked do not have the table.
    let tracks_games: bool =
        db.query_row("select exists(select 1 from sqlite_master where name='aberto')", [], |r| r.get(0))?;
    let opened = if tracks_games {
        sessions(
            db,
            "select a.inicio,a.fim,coalesce(n.nome,a.app),null from aberto a left join app n on n.classe=a.app
             where a.fim>? and a.inicio<? order by a.inicio,a.app",
            range,
        )?
    } else {
        Vec::new()
    };
    for s in opened {
        let p = programs.position(s.app.clone(), Some("jogo".into()));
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
        medidos: selected.len(),
        ar_externo: air(selected),
        cpu: metric(&minutes, selected, CPU),
        gpu: metric(&minutes, selected, GPU),
        ssd: metric(&minutes, selected, SSD),
        gpu_w: metric(&minutes, selected, GPU_W),
    };
    let some_part = |selected: &[Index]| (!selected.is_empty()).then(|| part(selected));
    let in_local = |list: &[(i64, i64)]| -> Vec<Interval> {
        list.iter().map(|&(a, z)| Interval { inicio: local(a), fim: local(z) }).collect()
    };
    let mut usage: Vec<Usage> = programs
        .list
        .iter()
        .map(|p| {
            let game = p.open_s > 0;
            let behind: Vec<Index> = p.minutes.order.iter().copied().filter(|i| !p.focused.known.contains(i)).collect();
            Usage {
                app: p.name.clone(),
                categoria: p.category.clone(),
                minutos: round((if game { p.open_s } else { p.focus_s }) as f64 / 60.0),
                minutos_foco: round(p.focus_s as f64 / 60.0),
                deteccao: if game { Detection::Processo } else { Detection::Foco },
                em_foco: some_part(&p.focused.order).filter(|_| game),
                segundo_plano: some_part(&behind).filter(|_| game),
                total: part(&p.minutes.order),
                intervalos: in_local(&p.intervals),
                intervalos_foco: in_local(if game { &p.focus_intervals } else { &p.intervals }),
            }
        })
        .filter(|u| u.minutos > 0.0)
        .collect();
    usage.sort_by(|a, b| b.minutos.total_cmp(&a.minutos));

    let all: Vec<Index> = (0..minutes.len()).collect();
    let quiet: Vec<Index> = all
        .iter()
        .copied()
        .filter(|&i| {
            let m = &minutes[i];
            !playing.contains(&m.ts)
                && m.mean[CPU_USE].is_some_and(|x| x < 10.0)
                && m.mean[GPU_USE].unwrap_or(0.0) < 15.0
                && m.mean[GPU_W].unwrap_or(0.0) < 30.0
        })
        .collect();
    let quiet_mean = |column: usize| mean(quiet.iter().filter_map(|&i| minutes[i].mean[column]));
    let above =
        |column: usize, limit: f64| minutes.iter().filter(|m| m.peak[column].is_some_and(|x| x >= limit)).count();
    let whole = |column: usize| metric(&minutes, &all, column);
    let day = Day {
        data: date.into(),
        ligado_min: minutes.len(),
        metricas: Metrics {
            cpu: whole(CPU),
            gpu: whole(GPU),
            ssd: whole(SSD),
            gpu_w: whole(GPU_W),
            apu_w: whole(APU_W),
            cpu_uso: whole(CPU_USE),
            gpu_uso: whole(GPU_USE),
            ram: whole(RAM),
        },
        ocioso: (quiet.len() >= 5).then(|| Idle {
            minutos: quiet.len(),
            ar_externo: air(&quiet),
            cpu: quiet_mean(CPU),
            gpu: quiet_mean(GPU),
            ssd: quiet_mean(SSD),
        }),
        minutos_acima: Above {
            cpu80: above(CPU, 80.0),
            gpu80: above(GPU, 80.0),
            ssd70: above(SSD, 70.0),
            ssd83: above(SSD, 83.0),
        },
        clima: mean(air_at.iter().map(|x| x.1))
            .zip(max(air_at.iter().map(|x| x.1)))
            .map(|(media, max)| Outdoor { media, max }),
        usos: usage,
        quedas: db
            .prepare("select ultimo from boot where fim='abrupto' and ultimo>=? and ultimo<? order by n")?
            .query_map([range.0, range.1], |r| Ok(Outage { hora: local(r.get(0)?) }))?
            .collect::<Result<_, _>>()?,
        eventos: db
            .prepare("select ts,tipo,detalhe from evento where ts>=? and ts<? order by ts")?
            .query_map([range.0, range.1], |r| {
                Ok(Event { hora: local(r.get(0)?), tipo: r.get(1)?, detalhe: r.get(2)? })
            })?
            .collect::<Result<_, _>>()?,
    };
    Ok(Some((day, settled)))
}

fn stamp(source: &Source, db: &Connection) -> anyhow::Result<String> {
    let content: String = db.query_row(
        "select (select count(*)||','||total(ultimo) from boot where fim='abrupto')
             ||';'||(select count(*)||','||total(ts) from evento)
             ||';'||(select coalesce(group_concat(classe||'='||coalesce(nome,'')),'') from app)",
        [],
        |r| r.get(0),
    )?;
    Ok(format!("{};{content}", std::fs::metadata(source.data.database())?.ino()))
}

/// The JSON array of `/api/dias`.
pub fn list(source: &Source) -> anyhow::Result<String> {
    let Some(db) = open(source)? else { return Ok("[]".into()) };
    let stamp = stamp(source, &db)?;
    let newest: Option<i64> = db.query_row("select max(ts) from minuto", [], |r| r.get(0))?;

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
    let columns: Vec<String> = query.column_names().into_iter().map(Into::into).collect();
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

/// The day by minute, for the detailed chart.
pub fn series(source: &Source, date: &str) -> anyhow::Result<Option<Table>> {
    let Some(db) = open(source)? else { return Ok(None) };
    let Some((start, end)) = bounds(source, &db, date)? else { return Ok(None) };
    Ok(Some(table(&db, "select * from v_minuto where ts>=? and ts<? order by ts", &[start, end])?))
}

/// First second of a day that has measurements, so the panel can place `ts` on it without guessing the time zone.
pub fn start(source: &Source, date: &str) -> Option<i64> {
    time::day_bounds(date, &source.tz).map(|(start, _)| start)
}

/// Power limit of the GPU in the last boot, as the collector recorded it.
pub fn gpu_limit(source: &Source) -> anyhow::Result<Option<f64>> {
    let Some(db) = open(source)? else { return Ok(None) };
    // Databases from before the limit was recorded do not have the table.
    let recorded: bool =
        db.query_row("select exists(select 1 from sqlite_master where name='limite_gpu')", [], |r| r.get(0))?;
    if !recorded {
        return Ok(None);
    }
    let sql = "select w from limite_gpu where boot=(select max(n) from boot)";
    Ok(db.query_row(sql, [], |r| r.get(0)).optional()?.flatten())
}

/// The last raw samples, oldest first. None yet is an empty list: to the panel, `null` is still loading.
pub fn latest(source: &Source) -> anyhow::Result<Table> {
    let Some(db) = open(source)? else { return Ok(Table { columns: Vec::new(), rows: Vec::new() }) };
    let sql = "select * from (select * from v_amostra order by ts desc limit 120) order by ts";
    Ok(table(&db, sql, &[])?)
}

/// The game seen open in the last 75 s, if any.
pub fn open_game(source: &Source) -> Option<String> {
    let find = || -> anyhow::Result<Option<String>> {
        let Some(db) = open(source)? else { return Ok(None) };
        let sql = "select coalesce(n.nome,a.app) from aberto a left join app n on n.classe=a.app where a.fim>?
                   order by a.fim desc limit 1";
        Ok(db.query_row(sql, [time::now() - 75], |r| r.get(0)).optional()?)
    };
    find().unwrap_or(None)
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Item {
    pub tipo: &'static str,
    pub nome: String,
    pub sensor: &'static str,
    #[serde(flatten)]
    pub change: Change,
    pub minutos: (usize, usize),
}

type Temperatures = [(&'static str, Option<f64>); 3];

struct Side {
    minutes: usize,
    air: Option<f64>,
    values: Temperatures,
}

impl From<&Idle> for Side {
    fn from(x: &Idle) -> Self {
        Self { minutes: x.minutos, air: x.ar_externo, values: [("cpu", x.cpu), ("gpu", x.gpu), ("ssd", x.ssd)] }
    }
}

impl Side {
    /// For a game only the minutes in focus: a day with more background time would look cooler than it was.
    fn of(usage: &Usage) -> Option<Self> {
        let part = match usage.deteccao {
            Detection::Processo => usage.em_foco.as_ref()?,
            Detection::Foco => &usage.total,
        };
        let media = |m: &Option<Metric>| m.as_ref().map(|m| m.media);
        let values = [("cpu", media(&part.cpu)), ("gpu", media(&part.gpu)), ("ssd", media(&part.ssd))];
        (part.medidos >= 5).then_some(Self { minutes: part.medidos, air: part.ar_externo, values })
    }

    fn compare(&self, after: &Self, kind: &'static str, name: &str, items: &mut Vec<Item>) {
        let air = self.air.zip(after.air).map(|(a, b)| b - a);
        for ((sensor, x), (_, y)) in self.values.iter().zip(&after.values) {
            if let (Some(x), Some(y)) = (x, y) {
                items.push(Item {
                    tipo: kind,
                    nome: name.into(),
                    sensor,
                    change: Change::new(*x, *y, air),
                    minutos: (self.minutes, after.minutes),
                });
            }
        }
    }
}

/// Only what is fair: idle with idle, and the same program with itself, at least 5 measured minutes on each day.
pub fn compare(a: &Day, b: &Day) -> Vec<Item> {
    let mut items = Vec::new();
    if let (Some(x), Some(y)) = (&a.ocioso, &b.ocioso) {
        Side::from(x).compare(&y.into(), "ocioso", "Sem uso", &mut items);
    }
    for y in &b.usos {
        let before = a.usos.iter().find(|x| x.app == y.app).and_then(Side::of);
        if let (Some(before), Some(after)) = (before, Side::of(y)) {
            before.compare(&after, "app", &y.app, &mut items);
        }
    }
    items
}

#[cfg(test)]
mod tests;
