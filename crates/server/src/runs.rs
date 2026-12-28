//! Load-test runs, read from their logs. Nothing here changes or deletes a log.
use crate::{
    Source,
    judge::{Change, max, mean, tenth},
    weather,
};
use phlegethon_core::{
    config::Location,
    testlog::{self, PHASES},
    time,
};
use serde::Serialize;

/// `local` in the API.
#[derive(Clone, Debug, Serialize)]
pub struct Place {
    cidade: String,
    lat: f64,
    lon: f64,
    tz: String,
}

impl From<&Location> for Place {
    fn from(l: &Location) -> Self {
        Self { cidade: l.city.clone(), lat: l.latitude, lon: l.longitude, tz: l.timezone.clone() }
    }
}

/// One line of the log. A sensor that was not read is `null`, never zero.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Sample {
    /// Seconds since the first line.
    pub t: i64,
    pub hora: String,
    pub fase: String,
    pub cpu: Option<f64>,
    pub ssd: Option<f64>,
    pub gpu: Option<f64>,
    pub gpu_w: Option<f64>,
    pub gpu_uso: Option<f64>,
    pub apu_w: Option<f64>,
    pub ram_mb: Option<f64>,
    pub ssd_lido_kbs: Option<f64>,
    pub ssd_gravado_kbs: Option<f64>,
    #[serde(skip)]
    ts: i64,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Event {
    pub hora: String,
    pub texto: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct Log {
    pub leituras: Vec<Sample>,
    pub eventos: Vec<Event>,
    #[serde(rename = "final")]
    pub ending: String,
    /// Seconds since the file last changed.
    pub idade: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Status {
    Rodando,
    Concluido,
    Abortado,
    Interrompido,
    SemFim,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PhaseSummary {
    pub fase: String,
    pub n: usize,
    pub esperado: usize,
    pub completa: bool,
    pub cpu: Option<f64>,
    pub gpu: Option<f64>,
    pub ssd: Option<f64>,
    pub gpu_w: Option<f64>,
    pub apu_w: Option<f64>,
    pub pico_cpu: Option<f64>,
    pub pico_gpu: Option<f64>,
    pub pico_ssd: Option<f64>,
    pub ssd_lido_kbs: Option<f64>,
    pub ssd_gravado_kbs: Option<f64>,
    /// How much RAM or disk the phase was given, as the log has it.
    pub carga: Option<String>,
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
    pub inicio: String,
    pub fim: String,
    pub duracao: i64,
    pub status: Status,
    pub detalhe: String,
    pub validacao: bool,
    pub ultima_fase: String,
    pub clima: Option<weather::Reading>,
    pub fases: Vec<PhaseSummary>,
    /// Phases this machine had no room for, with the reason.
    pub puladas: Vec<Skipped>,
    pub picos: Peaks,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Skipped {
    pub fase: String,
    pub motivo: String,
}

#[derive(Debug, Serialize)]
pub struct Item {
    pub sensor: &'static str,
    #[serde(flatten)]
    pub change: Change,
}

#[derive(Debug, Serialize)]
pub struct PhaseChange {
    pub fase: String,
    pub parcial: bool,
    pub itens: Vec<Item>,
}

#[derive(Debug, Serialize)]
pub struct Comparison {
    pub de: String,
    pub para: String,
    pub ambiente: Option<f64>,
    pub fases: Vec<PhaseChange>,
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
    let mut log = Log { leituras: Vec::new(), eventos: Vec::new(), ending: String::new(), idade: age };
    let mut start = None;
    for line in text.split('\n') {
        if let Some(note) = line.strip_prefix("# ") {
            if dated(note) {
                let (hora, texto) = (note.get(..19).unwrap_or(note), note.get(20..).unwrap_or(""));
                log.eventos.push(Event { hora: hora.into(), texto: texto.into() });
            } else if log.ending.is_empty()
                && [testlog::DONE, testlog::ABORTED, testlog::INTERRUPTED].iter().any(|w| note.starts_with(w))
            {
                log.ending = note.into();
            }
        } else if dated(line) {
            // The last line can be cut short by a crash.
            let columns: Vec<&str> = line.split(',').collect();
            let (8.., Some(ts)) = (columns.len(), time::parse(columns[0], &source.tz)) else { continue };
            let number = |i: usize| {
                let x: Option<f64> = columns.get(i).and_then(|c| c.trim().parse().ok());
                x.filter(|x| x.is_finite())
            };
            log.leituras.push(Sample {
                t: ts - *start.get_or_insert(ts),
                hora: columns[0].into(),
                fase: columns[1].into(),
                cpu: number(2),
                ssd: number(3),
                gpu: number(4),
                gpu_w: number(5),
                gpu_uso: number(6),
                apu_w: number(8),
                ram_mb: number(9),
                ssd_lido_kbs: number(10),
                ssd_gravado_kbs: number(11),
                ts,
            });
        }
    }
    log
}

/// `(phase, text)` of the events `<word> <phase>: <text>`.
fn notes<'a>(log: &'a Log, word: &'a str) -> impl Iterator<Item = (&'a str, &'a str)> {
    log.eventos.iter().filter_map(move |e| e.texto.strip_prefix(word)?.trim_start().split_once(": "))
}

pub fn summary(source: &Source, id: &str, log: &Log) -> Option<Run> {
    let samples = &log.leituras;
    let (first, last) = (samples.first()?, samples.last()?);
    let done = log.ending.starts_with(testlog::DONE);
    let status = if done {
        Status::Concluido
    } else if log.ending.starts_with(testlog::ABORTED) {
        Status::Abortado
    } else if !log.ending.is_empty() {
        Status::Interrompido
    } else if log.idade < 20.0 {
        Status::Rodando
    } else {
        Status::SemFim
    };
    let detail = match status {
        Status::SemFim => "O log parou sem registro de fim: travamento ou perda de energia",
        _ => &log.ending,
    };
    let mut names: Vec<&str> = Vec::new();
    for s in samples {
        if !names.contains(&s.fase.as_str()) {
            names.push(&s.fase);
        }
    }
    let phases = names
        .iter()
        .map(|name| {
            let all: Vec<&Sample> = samples.iter().filter(|s| s.fase == *name).collect();
            // Steady state: the last 20 readings of the phase.
            let steady = &all[all.len().saturating_sub(20)..];
            let average = |f: fn(&Sample) -> Option<f64>| mean(steady.iter().filter_map(|s| f(s)));
            let peak = |f: fn(&Sample) -> Option<f64>| max(all.iter().filter_map(|s| f(s)));
            PhaseSummary {
                fase: (*name).into(),
                n: all.len(),
                esperado: PHASES.iter().find(|p| p.name == *name).map_or(all.len(), |p| p.seconds as usize),
                completa: last.fase != *name || done,
                cpu: average(|s| s.cpu),
                gpu: average(|s| s.gpu),
                ssd: average(|s| s.ssd),
                gpu_w: average(|s| s.gpu_w),
                apu_w: average(|s| s.apu_w),
                pico_cpu: peak(|s| s.cpu),
                pico_gpu: peak(|s| s.gpu),
                pico_ssd: peak(|s| s.ssd),
                ssd_lido_kbs: average(|s| s.ssd_lido_kbs),
                ssd_gravado_kbs: average(|s| s.ssd_gravado_kbs),
                carga: notes(log, testlog::AMOUNT).find(|(phase, _)| phase == name).map(|(_, text)| text.into()),
            }
        })
        .collect();
    let peak = |f: fn(&Sample) -> Option<f64>| max(samples.iter().filter_map(f));
    Some(Run {
        id: id.into(),
        inicio: first.hora.clone(),
        fim: last.hora.clone(),
        duracao: last.t,
        status,
        detalhe: detail.into(),
        validacao: samples.iter().all(|s| s.fase == "validacao"),
        ultima_fase: last.fase.clone(),
        clima: source.weather.at(&[samples[samples.len() / 2].ts]).0.pop().flatten(),
        fases: phases,
        puladas: notes(log, testlog::SKIPPED)
            .map(|(phase, why)| Skipped { fase: phase.into(), motivo: why.into() })
            .collect(),
        picos: Peaks { cpu: peak(|s| s.cpu), gpu: peak(|s| s.gpu), ssd: peak(|s| s.ssd), gpu_w: peak(|s| s.gpu_w) },
    })
}

pub fn run(source: &Source, id: &str) -> anyhow::Result<Option<Run>> {
    Ok(summary(source, id, &read(source, id)?))
}

/// Every run except the empty ones and the short validations.
pub fn list(source: &Source) -> anyhow::Result<Vec<Run>> {
    let mut runs = Vec::new();
    for id in ids(source)? {
        runs.extend(run(source, &id)?.filter(|r| !r.validacao));
    }
    Ok(runs)
}

/// Difference per phase both runs have, raw and without the outdoor-air difference. Negative means cooler.
///
/// A phase starts with the heat of the one before it, so both runs must have come from the same phase.
pub fn compare(a: &Run, b: &Run) -> Comparison {
    let air = a.clima.as_ref().zip(b.clima.as_ref()).map(|(a, b)| tenth(b.temp - a.temp));
    let phases = b
        .fases
        .iter()
        .filter_map(|after| {
            let before = a.fases.iter().find(|p| p.fase == after.fase)?;
            if before.n.min(after.n) < 15 || came_from(a, &after.fase) != came_from(b, &after.fase) {
                return None;
            }
            let sensors =
                [("cpu", before.cpu, after.cpu), ("gpu", before.gpu, after.gpu), ("ssd", before.ssd, after.ssd)];
            let items = sensors
                .into_iter()
                .filter_map(|(sensor, x, y)| Some(Item { sensor, change: Change::new(x?, y?, air) }))
                .collect();
            Some(PhaseChange { fase: after.fase.clone(), parcial: !before.completa || !after.completa, itens: items })
        })
        .collect();
    Comparison { de: a.id.clone(), para: b.id.clone(), ambiente: air, fases: phases }
}

fn came_from<'a>(run: &'a Run, phase: &str) -> Option<&'a str> {
    let at = run.fases.iter().position(|p| p.fase == phase)?;
    Some(&run.fases[at.checked_sub(1)?].fase)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::http::tests::fixture;

    fn log(lines: &[(&str, usize, i32)], ending: &str) -> String {
        let mut text = format!("{}\n# 2026-12-28 10:00:00 INICIANDO repouso\n", testlog::HEADER);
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
        let text = log(&[("repouso", 30, 50), ("cpu", 40, 70)], "2026-12-28 10:02:00,cpu,7\0\0\0");
        let cut = parse(&text, 100.0, &f.app.real);
        assert_eq!(cut.leituras.len(), 70);
        let run = summary(&f.app.real, "x", &cut).unwrap();
        assert_eq!((run.status, run.ultima_fase.as_str(), run.duracao), (Status::SemFim, "cpu", 69));
        assert_eq!((run.fases[0].completa, run.fases[1].completa), (true, false));
        assert_eq!((run.fases[1].n, run.fases[1].esperado), (40, 120));
        let status = |ending: &str, age: f64| {
            summary(&f.app.real, "x", &parse(&log(&[("cpu", 20, 70)], ending), age, &f.app.real)).unwrap().status
        };
        assert_eq!(status("", 5.0), Status::Rodando);
        assert_eq!(status("# CONCLUIDO | picos", 5.0), Status::Concluido);
        assert_eq!(status("# ABORTADO: CPU chegou a 90C", 99.0), Status::Abortado);
        assert_eq!(status("# INTERROMPIDO pelo usuario", 99.0), Status::Interrompido);
    }

    #[test]
    fn a_missing_sensor_is_null_and_does_not_enter_the_comparison() {
        let f = fixture(true);
        let line = |s: i32| format!("2026-12-28 10:00:{s:02},cpu,60,,,,,,\n");
        let text: String = (0..20).map(line).collect();
        let run = summary(&f.app.real, "x", &parse(&text, 99.0, &f.app.real)).unwrap();
        assert_eq!((run.fases[0].cpu, run.fases[0].gpu, run.picos.gpu_w), (Some(60.0), None, None));
        let c = compare(&run, &run);
        assert_eq!(c.fases[0].itens.iter().map(|i| i.sensor).collect::<Vec<_>>(), ["cpu"]);
        assert_eq!((c.ambiente, c.fases[0].itens[0].change.ajustado), (None, None));
    }

    #[test]
    fn a_phase_that_came_after_another_one_is_not_compared() {
        let f = fixture(true);
        let of = |phases: &[(&str, usize, i32)]| {
            summary(&f.app.real, "x", &parse(&log(phases, "# CONCLUIDO"), 99.0, &f.app.real)).unwrap()
        };
        let old = of(&[("picos", 20, 80), ("resfriamento", 20, 60)]);
        let new = of(&[("picos", 20, 80), ("ram", 20, 65), ("ssd", 20, 60), ("resfriamento", 20, 50)]);
        let names = |c: Comparison| c.fases.into_iter().map(|p| p.fase).collect::<Vec<_>>();
        assert_eq!(names(compare(&old, &new)), ["picos"]);
        assert_eq!(names(compare(&new, &new)), ["picos", "ram", "ssd", "resfriamento"]);
    }

    #[test]
    fn the_amounts_the_rates_and_the_skipped_phases_are_read() {
        let f = fixture(true);
        let mut text = String::from(
            "# 2026-12-28 10:00:00 PULANDO ram: só há 1,0 GB: pouco\n# 2026-12-28 10:00:00 INICIANDO ssd\n",
        );
        text += "# 2026-12-28 10:00:00 CARGA ssd: arquivo de 2,0 GB\n";
        text += "2026-12-28 10:00:01,ssd,60,40,50,12.5,8,Not Active,30,3900,2000000,140000\n";
        // An older log has fewer columns.
        text += "2026-12-28 10:00:02,resfriamento,60,40,50,12.5,8,Not Active,30\n";
        let run = summary(&f.app.real, "x", &parse(&text, 99.0, &f.app.real)).unwrap();
        assert_eq!(run.puladas, [Skipped { fase: "ram".into(), motivo: "só há 1,0 GB: pouco".into() }]);
        assert_eq!(run.fases[0].carga.as_deref(), Some("arquivo de 2,0 GB"));
        assert_eq!((run.fases[0].ssd_lido_kbs, run.fases[0].ssd_gravado_kbs), (Some(2e6), Some(14e4)));
        assert_eq!((run.fases[1].ssd_lido_kbs, run.fases[1].carga.as_deref()), (None, None));
    }

    #[test]
    fn short_phases_are_not_compared() {
        let f = fixture(true);
        let of = |n| {
            let text = log(&[("repouso", 14, 50), ("cpu", n, 70)], "");
            summary(&f.app.real, "x", &parse(&text, 99.0, &f.app.real)).unwrap()
        };
        assert_eq!(compare(&of(20), &of(20)).fases.len(), 1);
        assert_eq!(compare(&of(20), &of(14)).fases.len(), 0);
    }
}
