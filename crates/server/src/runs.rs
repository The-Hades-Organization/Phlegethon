//! Load-test runs, read from their logs. Nothing here changes or deletes a log.
use crate::{
    Source, days,
    judge::{Change, GpuPower, gpu_power, max, mean, tenth},
    power::{Power, comparable},
    weather,
};
use phlegethon_core::{
    config::Location,
    legacy,
    power::PowerSource,
    testlog::{self, PHASES},
    time,
};
use serde::Serialize;

/// `place` in the API.
#[derive(Clone, Debug, Serialize)]
pub struct Place {
    city: String,
    lat: f64,
    lon: f64,
    tz: String,
}

impl From<&Location> for Place {
    fn from(l: &Location) -> Self {
        Self { city: l.city.clone(), lat: l.latitude, lon: l.longitude, tz: l.timezone.clone() }
    }
}

/// One line of the log. A sensor that was not read is `null`, never zero.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Sample {
    /// Seconds since the first line.
    pub t: i64,
    pub time: String,
    pub phase: String,
    pub cpu: Option<f64>,
    pub ssd: Option<f64>,
    pub gpu: Option<f64>,
    pub gpu_w: Option<f64>,
    pub gpu_use: Option<f64>,
    pub apu_w: Option<f64>,
    pub ram_mb: Option<f64>,
    pub ssd_read_kbs: Option<f64>,
    pub ssd_written_kbs: Option<f64>,
    /// Power limit of the GPU in force at this reading.
    pub gpu_limit_w: Option<f64>,
    /// `null` is unknown, as in the logs that do not have it.
    pub power: Option<PowerSource>,
    #[serde(skip)]
    ts: i64,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Event {
    pub time: String,
    pub text: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct Log {
    pub samples: Vec<Sample>,
    pub events: Vec<Event>,
    pub ending: String,
    /// Seconds since the file last changed.
    pub age: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Status {
    Running,
    Done,
    Aborted,
    Interrupted,
    NoEnd,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PhaseSummary {
    pub phase: String,
    pub n: usize,
    pub expected: usize,
    pub complete: bool,
    pub cpu: Option<f64>,
    pub gpu: Option<f64>,
    pub ssd: Option<f64>,
    pub gpu_w: Option<f64>,
    pub apu_w: Option<f64>,
    pub peak_cpu: Option<f64>,
    pub peak_gpu: Option<f64>,
    pub peak_ssd: Option<f64>,
    pub ssd_read_kbs: Option<f64>,
    pub ssd_written_kbs: Option<f64>,
    /// How much RAM or disk the phase was given, as the log has it.
    pub load: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Peaks {
    pub cpu: Option<f64>,
    pub gpu: Option<f64>,
    pub ssd: Option<f64>,
    pub gpu_w: Option<f64>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Run {
    pub id: String,
    pub start: String,
    pub end: String,
    pub duration: i64,
    pub status: Status,
    pub detail: String,
    pub validation: bool,
    pub last_phase: String,
    pub weather: Option<weather::Reading>,
    pub phases: Vec<PhaseSummary>,
    /// Phases this machine had no room for, with the reason.
    pub skipped: Vec<Skipped>,
    pub peaks: Peaks,
    pub gpu_power: Option<GpuPower>,
    /// `null` on a machine without a battery: it does not apply, and changes nothing.
    pub power: Option<Power>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Skipped {
    pub phase: String,
    pub reason: String,
}

#[derive(Debug, Serialize)]
pub struct Item {
    pub sensor: &'static str,
    #[serde(flatten)]
    pub change: Change,
}

#[derive(Debug, Serialize)]
pub struct PhaseChange {
    pub phase: String,
    pub partial: bool,
    pub items: Vec<Item>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Comparison {
    pub from: String,
    pub to: String,
    pub outdoor: Option<f64>,
    /// Whether both ran, from start to end, on the same known power source. If not, there is nothing to compare.
    pub same_power: bool,
    pub phases: Vec<PhaseChange>,
}

/// Phase names and lengths, as `[name, seconds]`.
pub fn phases() -> Vec<(&'static str, u32)> {
    PHASES.iter().map(|p| (p.name, p.seconds)).collect()
}

/// Ids of the logs, oldest first.
pub fn ids(source: &Source) -> anyhow::Result<Vec<String>> {
    let entries = match std::fs::read_dir(source.data.logs()) {
        Ok(entries) => entries,
        // No test has run yet.
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e.into()),
    };
    let mut ids = Vec::new();
    for entry in entries {
        if let Some(id) = entry?.file_name().to_str().and_then(testlog::id_of) {
            ids.push(id.to_string());
        }
    }
    ids.sort_unstable();
    Ok(ids)
}

pub fn exists(source: &Source, id: &str) -> bool {
    testlog::is_id(id) && source.data.logs().join(testlog::file_name(id)).is_file()
}

pub fn read(source: &Source, id: &str) -> anyhow::Result<Log> {
    anyhow::ensure!(testlog::is_id(id), "invalid id");
    let file = source.data.logs().join(testlog::file_name(id));
    let modified = jiff::Timestamp::try_from(std::fs::metadata(&file)?.modified()?)?;
    let age = jiff::Timestamp::now().as_microsecond() - modified.as_microsecond();
    let bytes = std::fs::read(&file)?;
    Ok(parse(&String::from_utf8_lossy(&bytes), age as f64 / 1e6, source))
}

fn dated(line: &str) -> bool {
    let b = line.as_bytes();
    b.len() > 4 && b[..4].iter().all(u8::is_ascii_digit) && b[4] == b'-'
}

fn parse(text: &str, age: f64, source: &Source) -> Log {
    // A power cut can leave a block of NULs at the end of the file.
    let text = text.replace('\0', "");
    let mut log = Log { samples: Vec::new(), events: Vec::new(), ending: String::new(), age };
    let mut start = None;
    for line in text.split('\n') {
        if let Some(note) = line.strip_prefix("# ") {
            if dated(note) {
                let (time, text) = (note.get(..19).unwrap_or(note), note.get(20..).unwrap_or(""));
                log.events.push(Event { time: time.into(), text: legacy::event(text).into() });
            } else if log.ending.is_empty() {
                let note = legacy::ending(note);
                if [testlog::DONE, testlog::ABORTED, testlog::INTERRUPTED].iter().any(|w| note.starts_with(w)) {
                    log.ending = note.into();
                }
            }
        } else if dated(line) {
            // The last line can be cut short by a crash.
            let columns: Vec<&str> = line.split(',').collect();
            let (8.., Some(ts)) = (columns.len(), time::parse(columns[0], &source.tz)) else { continue };
            let number = |i: usize| {
                let x: Option<f64> = columns.get(i).and_then(|c| c.trim().parse().ok());
                x.filter(|x| x.is_finite())
            };
            log.samples.push(Sample {
                t: ts - *start.get_or_insert(ts),
                time: columns[0].into(),
                phase: legacy::phase(columns[1]).into(),
                cpu: number(2),
                ssd: number(3),
                gpu: number(4),
                gpu_w: number(5),
                gpu_use: number(6),
                apu_w: number(8),
                ram_mb: number(9),
                ssd_read_kbs: number(10),
                ssd_written_kbs: number(11),
                gpu_limit_w: number(12),
                power: columns.get(13).and_then(|c| PowerSource::from_word(c.trim())),
                ts,
            });
        }
    }
    log
}

/// `(phase, text)` of the events `<word> <phase>: <text>`.
fn notes<'a>(log: &'a Log, word: &'a str) -> impl Iterator<Item = (&'a str, &'a str)> {
    log.events.iter().filter_map(move |e| e.text.strip_prefix(word)?.trim_start().split_once(": "))
}

/// Each reading of the GPU power is judged by the limit of its moment. The older logs do not have it, but the collector
/// may have been recording it meanwhile.
fn gpu(source: &Source, samples: &[Sample]) -> Option<GpuPower> {
    let recorded = match (samples.first(), samples.last()) {
        (Some(a), Some(z)) if samples.iter().all(|s| s.gpu_limit_w.is_none()) => {
            // Without a history, or while it is being converted, the limit is just unknown.
            days::gpu_limits(source, (a.ts - 60, z.ts)).unwrap_or_default()
        }
        _ => Default::default(),
    };
    let limit = |s: &Sample| s.gpu_limit_w.or_else(|| recorded.get(&(s.ts.div_euclid(60) * 60)).copied());
    gpu_power(samples.iter().filter_map(|s| Some((s.gpu_w?, limit(s)))))
}

pub fn summary(source: &Source, id: &str, log: &Log) -> Option<Run> {
    let samples = &log.samples;
    let (first, last) = (samples.first()?, samples.last()?);
    let done = log.ending.starts_with(testlog::DONE);
    let status = if done {
        Status::Done
    } else if log.ending.starts_with(testlog::ABORTED) {
        Status::Aborted
    } else if !log.ending.is_empty() {
        Status::Interrupted
    } else if log.age < 20.0 {
        Status::Running
    } else {
        Status::NoEnd
    };
    let detail = match status {
        Status::NoEnd => "O log parou sem registro de fim: travamento ou perda de energia",
        _ => &log.ending,
    };
    let mut names: Vec<&str> = Vec::new();
    for s in samples {
        if !names.contains(&s.phase.as_str()) {
            names.push(&s.phase);
        }
    }
    let phases = names
        .iter()
        .map(|name| {
            let all: Vec<&Sample> = samples.iter().filter(|s| s.phase == *name).collect();
            // Steady state: the last 20 readings of the phase.
            let steady = &all[all.len().saturating_sub(20)..];
            let average = |f: fn(&Sample) -> Option<f64>| mean(steady.iter().filter_map(|s| f(s)));
            let peak = |f: fn(&Sample) -> Option<f64>| max(all.iter().filter_map(|s| f(s)));
            PhaseSummary {
                phase: (*name).into(),
                n: all.len(),
                expected: PHASES.iter().find(|p| p.name == *name).map_or(all.len(), |p| p.seconds as usize),
                complete: last.phase != *name || done,
                cpu: average(|s| s.cpu),
                gpu: average(|s| s.gpu),
                ssd: average(|s| s.ssd),
                gpu_w: average(|s| s.gpu_w),
                apu_w: average(|s| s.apu_w),
                peak_cpu: peak(|s| s.cpu),
                peak_gpu: peak(|s| s.gpu),
                peak_ssd: peak(|s| s.ssd),
                ssd_read_kbs: average(|s| s.ssd_read_kbs),
                ssd_written_kbs: average(|s| s.ssd_written_kbs),
                load: notes(log, testlog::AMOUNT).find(|(phase, _)| phase == name).map(|(_, text)| text.into()),
            }
        })
        .collect();
    let peak = |f: fn(&Sample) -> Option<f64>| max(samples.iter().filter_map(f));
    Some(Run {
        id: id.into(),
        start: first.time.clone(),
        end: last.time.clone(),
        duration: last.t,
        status,
        detail: detail.into(),
        validation: samples.iter().all(|s| s.phase == "validation"),
        last_phase: last.phase.clone(),
        weather: source.weather.at(&[samples[samples.len() / 2].ts]).0.pop().flatten(),
        phases,
        skipped: notes(log, testlog::SKIPPED)
            .map(|(phase, why)| Skipped { phase: phase.into(), reason: why.into() })
            .collect(),
        peaks: Peaks { cpu: peak(|s| s.cpu), gpu: peak(|s| s.gpu), ssd: peak(|s| s.ssd), gpu_w: peak(|s| s.gpu_w) },
        gpu_power: gpu(source, samples),
        power: Power::of(samples.iter().map(|s| s.power)).on(days::has_battery(source).unwrap_or(false)),
    })
}

pub fn run(source: &Source, id: &str) -> anyhow::Result<Option<Run>> {
    Ok(summary(source, id, &read(source, id)?))
}

/// Every run except the empty ones and the short validations.
pub fn list(source: &Source) -> anyhow::Result<Vec<Run>> {
    let mut runs = Vec::new();
    for id in ids(source)? {
        runs.extend(run(source, &id)?.filter(|r| !r.validation));
    }
    Ok(runs)
}

/// Difference per phase both runs have, raw and without the outdoor-air difference. Negative means cooler.
///
/// A phase starts with the heat of the one before it, so both runs must have come from the same phase. The limits of the
/// CPU and the GPU move with the power source, so it must be the same too.
pub fn compare(a: &Run, b: &Run) -> Comparison {
    let air = a.weather.as_ref().zip(b.weather.as_ref()).map(|(a, b)| tenth(b.temp - a.temp));
    let same_power = a.power == b.power && comparable(a.power);
    let phases = b
        .phases
        .iter()
        .filter(|_| same_power)
        .filter_map(|after| {
            let before = a.phases.iter().find(|p| p.phase == after.phase)?;
            if before.n.min(after.n) < 15 || came_from(a, &after.phase) != came_from(b, &after.phase) {
                return None;
            }
            let sensors =
                [("cpu", before.cpu, after.cpu), ("gpu", before.gpu, after.gpu), ("ssd", before.ssd, after.ssd)];
            let items = sensors
                .into_iter()
                .filter_map(|(sensor, x, y)| Some(Item { sensor, change: Change::new(x?, y?, air) }))
                .collect();
            Some(PhaseChange { phase: after.phase.clone(), partial: !before.complete || !after.complete, items })
        })
        .collect();
    Comparison { from: a.id.clone(), to: b.id.clone(), outdoor: air, same_power, phases }
}

fn came_from<'a>(run: &'a Run, phase: &str) -> Option<&'a str> {
    let at = run.phases.iter().position(|p| p.phase == phase)?;
    Some(&run.phases[at.checked_sub(1)?].phase)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::http::tests::fixture;

    fn log(lines: &[(&str, usize, i32)], ending: &str) -> String {
        let mut text = format!("{}\n# 2026-12-28 10:00:00 STARTING idle\n", testlog::HEADER);
        let mut n = 0;
        for (phase, count, cpu) in lines {
            for _ in 0..*count {
                n += 1;
                let (m, s) = (n / 60, n % 60);
                text += &format!("2026-12-28 10:{m:02}:{s:02},{phase},{cpu},40,50,12.5,8,Not Active,30\n");
            }
        }
        text + ending
    }

    #[test]
    fn a_log_without_an_ending_is_never_called_finished() {
        let f = fixture(true);
        let text = log(&[("idle", 30, 50), ("cpu", 40, 70)], "2026-12-28 10:02:00,cpu,7\0\0\0");
        let cut = parse(&text, 100.0, &f.app.real);
        assert_eq!(cut.samples.len(), 70);
        let run = summary(&f.app.real, "x", &cut).unwrap();
        assert_eq!((run.status, run.last_phase.as_str(), run.duration), (Status::NoEnd, "cpu", 69));
        assert_eq!((run.phases[0].complete, run.phases[1].complete), (true, false));
        assert_eq!((run.phases[1].n, run.phases[1].expected), (40, 120));
        let status = |ending: &str, age: f64| {
            summary(&f.app.real, "x", &parse(&log(&[("cpu", 20, 70)], ending), age, &f.app.real)).unwrap().status
        };
        assert_eq!(status("", 5.0), Status::Running);
        assert_eq!(status("# DONE | picos", 5.0), Status::Done);
        assert_eq!(status("# ABORTED: CPU chegou a 90C", 99.0), Status::Aborted);
        assert_eq!(status("# INTERRUPTED pelo usuario", 99.0), Status::Interrupted);
    }

    #[test]
    fn a_missing_sensor_is_null_and_does_not_enter_the_comparison() {
        let f = fixture(true);
        let line = |s: i32| format!("2026-12-28 10:00:{s:02},cpu,60,,,,,,\n");
        let text: String = (0..20).map(line).collect();
        let run = summary(&f.app.real, "x", &parse(&text, 99.0, &f.app.real)).unwrap();
        assert_eq!((run.phases[0].cpu, run.phases[0].gpu, run.peaks.gpu_w), (Some(60.0), None, None));
        let c = compare(&run, &run);
        assert_eq!(c.phases[0].items.iter().map(|i| i.sensor).collect::<Vec<_>>(), ["cpu"]);
        assert_eq!((c.outdoor, c.phases[0].items[0].change.adjusted), (None, None));
    }

    #[test]
    fn the_power_of_a_test_is_judged_by_the_limit_of_each_moment() {
        let f = fixture(true);
        let line = |s: i32, w: i32, limit: &str| {
            format!("2026-12-28 10:00:{s:02},cpu,60,40,50,{w},8,Not Active,30,,,{limit}\n")
        };
        let of = |text: String| summary(&f.app.real, "x", &parse(&text, 99.0, &f.app.real)).unwrap().gpu_power.unwrap();
        // Unplugged halfway: 90 W was within the limit of its moment.
        let moved = of(line(1, 90, ",95") + &line(2, 34, ",35"));
        assert_eq!(moved, GpuPower { w: 90.0, limit: Some(95.0), over: None });
        assert_eq!(of(line(1, 90, ",95") + &line(2, 45, ",35")).over.unwrap().w, 45.0);

        // An older log has no limit: the one of the history counts, and without it there is no verdict.
        let old = line(1, 90, "");
        assert_eq!(of(old.clone()), GpuPower { w: 90.0, limit: None, over: None });
        let ts = time::parse("2026-12-28 10:00:00", &f.app.real.tz).unwrap();
        let db = phlegethon_core::db::open_writer(&f.app.real.data.database()).unwrap();
        db.execute("insert into minute(ts,gpu_limit_w) values(?,950)", [ts]).unwrap();
        assert_eq!(of(old).limit, Some(95.0));
    }

    #[test]
    fn only_tests_on_the_same_power_source_are_compared() {
        let f = fixture(true);
        let run = |sources: [&str; 2]| {
            let line = |s: usize| {
                format!("2026-12-28 10:00:{s:02},cpu,60,40,50,12.5,8,Not Active,30,,,,,{}\n", sources[s / 10])
            };
            let text: String = (0..20).map(line).collect();
            summary(&f.app.real, "x", &parse(&text, 99.0, &f.app.real)).unwrap()
        };
        let old = || summary(&f.app.real, "x", &parse(&log(&[("cpu", 20, 60)], ""), 99.0, &f.app.real)).unwrap();
        let compared = |a: &Run, b: &Run| {
            let c = compare(a, b);
            assert_eq!(c.same_power, !c.phases.is_empty());
            c.same_power
        };
        // A desktop: what is not applicable and what older logs do not say are the same.
        let desktop = run(["none"; 2]);
        assert_eq!((desktop.power, old().power), (None, None));
        assert!(compared(&old(), &old()) && compared(&old(), &desktop) && compared(&desktop, &desktop));

        let (ac, battery, changed) = (run(["ac"; 2]), run(["battery"; 2]), run(["ac", "battery"]));
        assert_eq!(changed.power, Some(Power::Changed));
        assert!(compared(&ac, &ac) && compared(&battery, &battery));
        assert!(!compared(&ac, &battery) && !compared(&changed, &changed) && !compared(&changed, &ac));
        assert!(!compared(&old(), &ac), "unknown is not AC");

        // Once the history shows a battery, an older log could have been on either source.
        let db = phlegethon_core::db::open_writer(&f.app.real.data.database()).unwrap();
        db.execute("insert into minute(ts,power_source) values(60,1)", []).unwrap();
        assert_eq!(old().power, Some(Power::Unknown));
        assert!(!compared(&old(), &old()));
        assert_eq!(run(["ac", ""]).power, Some(Power::Unknown));
    }

    #[test]
    fn a_phase_that_came_after_another_one_is_not_compared() {
        let f = fixture(true);
        let of = |phases: &[(&str, usize, i32)]| {
            summary(&f.app.real, "x", &parse(&log(phases, "# DONE"), 99.0, &f.app.real)).unwrap()
        };
        let old = of(&[("bursts", 20, 80), ("cooldown", 20, 60)]);
        let new = of(&[("bursts", 20, 80), ("ram", 20, 65), ("ssd", 20, 60), ("cooldown", 20, 50)]);
        let names = |c: Comparison| c.phases.into_iter().map(|p| p.phase).collect::<Vec<_>>();
        assert_eq!(names(compare(&old, &new)), ["bursts"]);
        assert_eq!(names(compare(&new, &new)), ["bursts", "ram", "ssd", "cooldown"]);
    }

    #[test]
    fn the_amounts_the_rates_and_the_skipped_phases_are_read() {
        let f = fixture(true);
        let mut text = String::from(
            "# 2026-12-28 10:00:00 SKIPPING ram: só há 1,0 GB: pouco\n# 2026-12-28 10:00:00 STARTING ssd\n",
        );
        text += "# 2026-12-28 10:00:00 LOAD ssd: arquivo de 2,0 GB\n";
        text += "2026-12-28 10:00:01,ssd,60,40,50,12.5,8,Not Active,30,3900,2000000,140000\n";
        // An older log has fewer columns.
        text += "2026-12-28 10:00:02,cooldown,60,40,50,12.5,8,Not Active,30\n";
        let run = summary(&f.app.real, "x", &parse(&text, 99.0, &f.app.real)).unwrap();
        assert_eq!(run.skipped, [Skipped { phase: "ram".into(), reason: "só há 1,0 GB: pouco".into() }]);
        assert_eq!(run.phases[0].load.as_deref(), Some("arquivo de 2,0 GB"));
        assert_eq!((run.phases[0].ssd_read_kbs, run.phases[0].ssd_written_kbs), (Some(2e6), Some(14e4)));
        assert_eq!((run.phases[1].ssd_read_kbs, run.phases[1].load.as_deref()), (None, None));
    }

    #[test]
    fn short_phases_are_not_compared() {
        let f = fixture(true);
        let of = |n| {
            let text = log(&[("idle", 14, 50), ("cpu", n, 70)], "");
            summary(&f.app.real, "x", &parse(&text, 99.0, &f.app.real)).unwrap()
        };
        assert_eq!(compare(&of(20), &of(20)).phases.len(), 1);
        assert_eq!(compare(&of(20), &of(14)).phases.len(), 0);
    }
}
