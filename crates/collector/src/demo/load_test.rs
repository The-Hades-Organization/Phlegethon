//! Load tests: a synthetic base curve, shifted by the outdoor air and stretched by each test's factors.
use super::{GPU_LIMIT, Week, timestamp, weather::air};
use phlegethon_core::{
    power::PowerSource,
    testlog::{self, DONE, HEADER, PHASES},
    time,
};
use std::{fmt::Write, fs, path::Path};

/// Outdoor temperature at which the base curve holds.
const BASE_AIR: f64 = 32.0;
const IDLE_CPU: f64 = 51.0;
const IDLE_GPU: f64 = 46.0;
const IDLE_SSD: f64 = 41.0;

pub struct LoadTest {
    pub day: i8,
    pub hour: i8,
    pub minute: i8,
    /// Heating above idle, against the base curve.
    pub cpu: f64,
    pub gpu: f64,
    pub ssd: f64,
    /// Second at which the machine goes down, leaving the log without an end.
    pub cut: Option<u32>,
}

struct Second {
    phase: &'static str,
    cpu_c: f64,
    gpu_c: f64,
    ssd_c: f64,
    cpu_w: f64,
    gpu_w: f64,
    cpu_use: f64,
    gpu_use: f64,
    ram: f64,
    disk: f64,
    /// Whether this second starts or ends a phase.
    first: bool,
    last: bool,
}

/// First-order heating: the GPU follows its load, the CPU its own plus part of the GPU's, and the SSD slowly both.
fn base_curve() -> Vec<Second> {
    let (mut cpu, mut shared, mut gpu, mut ssd) = (0.0, 0.0, 0.0, 0.0);
    let mut curve = Vec::new();
    for phase in &PHASES {
        for s in 0..phase.seconds {
            let on = f64::from(u8::from(!phase.toggles || s % 10 < 5));
            let c = f64::from(u8::from(phase.cpu)) * on;
            let g = f64::from(phase.gpu) * on;
            let (ram, disk) = (f64::from(u8::from(phase.ram)), f64::from(u8::from(phase.ssd)));
            cpu += (9.0 * c + 5.0 * ram + 2.0 * disk - cpu) / 12.0;
            gpu += (30.0 * g - gpu) / 45.0;
            shared += (0.6 * gpu - shared) / 30.0;
            ssd += (12.0 * g + 2.5 * c + 18.0 * disk - ssd) / 150.0;
            curve.push(Second {
                phase: phase.name,
                cpu_c: cpu + shared,
                gpu_c: gpu,
                ssd_c: ssd,
                cpu_w: 14.0 + 20.0 * c + 4.0 * g + 12.0 * ram + 5.0 * disk,
                gpu_w: 12.0 + 109.0 * g,
                cpu_use: 5.0 + 94.0 * c + 33.0 * ram + 12.0 * disk,
                gpu_use: 3.0 + 96.0 * g,
                ram,
                disk,
                first: s == 0,
                last: s + 1 == phase.seconds,
            });
        }
    }
    curve
}

#[derive(Clone, Copy)]
struct Line {
    ts: i64,
    cpu_c: f64,
    ssd_c: f64,
    gpu_c: f64,
    gpu_w: f64,
    gpu_use: f64,
    cpu_w: f64,
    cpu_use: f64,
}

impl LoadTest {
    pub fn write(&self, week: &mut Week, logs: &Path) -> anyhow::Result<()> {
        let start = timestamp(self.day, self.hour, self.minute, 7, week.tz)?;
        let shift = (air(start, week.tz) - BASE_AIR) * 0.55;
        let mut csv = format!("{HEADER}\n");
        let mut lines = Vec::new();
        for (ts, s) in (start..).zip(base_curve()) {
            if self.cut.is_some_and(|cut| ts - start > i64::from(cut)) {
                break;
            }
            let mut heat = |idle: f64, rise: f64| (idle + shift + rise + week.random.gauss(0.0, 0.3)).round();
            let line = Line {
                ts,
                cpu_c: heat(IDLE_CPU, s.cpu_c * self.cpu),
                ssd_c: heat(IDLE_SSD, s.ssd_c * self.ssd),
                gpu_c: heat(IDLE_GPU, s.gpu_c * self.gpu),
                gpu_w: week.random.gauss(s.gpu_w, 1.0).max(9.0),
                gpu_use: week.random.gauss(s.gpu_use, 2.0).clamp(0.0, 100.0).round(),
                cpu_w: week.random.gauss(s.cpu_w, 1.5).max(5.0).round(),
                cpu_use: s.cpu_use,
            };
            let time = time::format(ts, week.tz);
            if s.first {
                writeln!(csv, "# {time} {} {}", testlog::STARTING, s.phase)?;
                if s.ram > 0.0 {
                    writeln!(csv, "# {time} {} {}: até 3,2 GB de RAM", testlog::AMOUNT, s.phase)?;
                }
                if s.disk > 0.0 {
                    writeln!(csv, "# {time} {} {}: arquivo de 2,0 GB, até 16,0 GB gravados", testlog::AMOUNT, s.phase)?;
                }
            }
            writeln!(
                csv,
                "{time},{},{},{},{},{:.1},{},Not Active,{},{},{},{},{GPU_LIMIT},{}",
                s.phase,
                line.cpu_c,
                line.ssd_c,
                line.gpu_c,
                line.gpu_w,
                line.gpu_use,
                line.cpu_w,
                3900.0 + 3277.0 * s.ram,
                40.0 + 1_750_000.0 * s.disk,
                300.0 + 126_000.0 * s.disk,
                PowerSource::NotApplicable.word()
            )?;
            if s.last {
                writeln!(csv, "# {time} {} {2}\n# {time} {} {2}", testlog::RELEASING, testlog::END, s.phase)?;
            }
            lines.push(line);
        }
        if self.cut.is_none() {
            writeln!(csv, "# {DONE} | simulado")?;
        }
        let id = format!("202612{}-{:02}{:02}07", self.day, self.hour, self.minute);
        fs::write(logs.join(testlog::file_name(&id)), csv)?;
        self.as_collected(week, &lines)
    }

    /// The collector would have been measuring during the test too.
    fn as_collected(&self, week: &mut Week, lines: &[Line]) -> anyhow::Result<()> {
        let (Some(first), Some(last)) = (lines.first(), lines.last()) else { return Ok(()) };
        week.boot(first.ts - 90, last.ts, self.cut.is_some())?;
        for minute in lines.chunk_by(|a, b| a.ts / 60 == b.ts / 60) {
            let mean = |f: fn(&Line) -> f64| minute.iter().map(f).sum::<f64>() / minute.len() as f64;
            let max = |f: fn(&Line) -> f64| minute.iter().map(f).fold(0.0, f64::max);
            let (cpu_use, gpu_use) = (mean(|l| l.cpu_use), mean(|l| l.gpu_use));
            let averages = [
                mean(|l| l.cpu_c),
                cpu_use,
                if cpu_use > 50.0 { 4200.0 } else { 1900.0 },
                mean(|l| l.cpu_w),
                mean(|l| l.gpu_c),
                gpu_use,
                mean(|l| l.gpu_w),
                if gpu_use > 50.0 { 1800.0 } else { 300.0 },
                900.0,
                40.0,
                1.0,
                mean(|l| l.ssd_c),
                5.0,
                40.0,
                3900.0,
                0.0,
            ];
            let peaks = [
                max(|l| l.cpu_c),
                max(|l| l.cpu_use),
                max(|l| l.cpu_w),
                max(|l| l.gpu_c),
                max(|l| l.gpu_use),
                max(|l| l.gpu_w),
                max(|l| l.ssd_c),
                4000.0,
            ];
            week.minute(minute[0].ts.div_euclid(60) * 60, minute.len() as i64, averages, peaks)?;
        }
        Ok(())
    }
}
