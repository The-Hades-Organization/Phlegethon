//! The test itself: phases, one reading per second, cut-offs and the log.
use crate::{
    End, Outcome, Peaks,
    children::{Children, Launcher},
    clock::Clock,
    disk,
    log::Log,
    memory::gigabytes,
    room::Room,
    signals,
    watchdog::Watchdog,
};
use anyhow::Context;
use jiff::tz::TimeZone;
use phlegethon_core::{
    config::Limits,
    lock::TestLock,
    paths::DataDir,
    power::PowerSource,
    testlog::{self, PHASES, Phase},
    time,
};
use phlegethon_sensors::{HW_POWER_BRAKE, Reading, Source};
use std::{
    io::{self, Write},
    panic::{AssertUnwindSafe, catch_unwind},
    path::PathBuf,
    time::Duration,
};

const SECOND: Duration = Duration::from_secs(1);
const TOGGLE: Duration = Duration::from_secs(5);
/// How long a signal takes to be noticed while sleeping.
const SLICE: Duration = Duration::from_millis(50);

pub struct Plan {
    pub phases: Vec<Phase>,
    /// CPU threads in the phases that load the CPU.
    pub threads: usize,
}

impl Plan {
    pub fn full() -> Self {
        // Not `available_parallelism`: that one shrinks under a cgroup quota or an affinity mask.
        // SAFETY: sysconf takes an integer and has no preconditions.
        let online = unsafe { libc::sysconf(libc::_SC_NPROCESSORS_ONLN) };
        Self { phases: PHASES.to_vec(), threads: usize::try_from(online).unwrap_or(1).max(1) }
    }
    pub fn validation() -> Self {
        Self { phases: vec![Phase { name: "validation", seconds: 8, cpu: true, gpu: 0.1, ..Phase::IDLE }], threads: 1 }
    }
}

/// Everything a test replaces to run without heating anything.
pub struct Rig<'a> {
    pub source: &'a mut dyn Source,
    pub launcher: &'a dyn Launcher,
    pub clock: &'a dyn Clock,
    pub room: &'a dyn Room,
    pub plan: Plan,
    /// Silence of the loop after which the watchdog kills the load.
    pub max_silence: Duration,
}

pub fn run(data: &DataDir, limits: Limits, rig: Rig) -> anyhow::Result<Outcome> {
    let _lock = TestLock::acquire(data)?;
    let first = Sample::from_reading(&rig.source.read()).map_err(|missing| {
        anyhow::anyhow!(
            "o teste de carga não começou: sem leitura de {missing}. Ele precisa dos sensores de CPU, SSD e GPU NVIDIA \
             para saber quando cortar a carga"
        )
    })?;
    let _signals = signals::install()?;
    let watchdog = Watchdog::start(rig.max_silence)?;
    let tz = TimeZone::system();
    let log = Log::create(&data.logs(), rig.clock.wall(), &tz)
        .with_context(|| format!("não foi possível criar o log em {}", data.logs().display()))?;
    say(&format!("Log: {}\n", log.path.display()));

    let mut test = Test { rig, limits, log, tz, peaks: None, watchdog: &watchdog, load: Children::new(&watchdog) };
    // A panic has to release the load and finish the log like any other failure: a log without an end means a crash of
    // the machine.
    let result = catch_unwind(AssertUnwindSafe(|| test.phases()))
        .unwrap_or_else(|_| Err(Stop::Abort("erro interno do programa".into())));
    test.load.stop();

    let peaks = test.peaks.unwrap_or(first.peaks());
    let (word, end) = match result {
        Ok(()) => (testlog::DONE.to_owned(), End::Done),
        Err(Stop::Interrupted) => (format!("{} pelo usuario", testlog::INTERRUPTED), End::Interrupted),
        Err(Stop::Abort(reason)) => {
            let reason = reason.replace(['\n', '\r'], " ");
            (format!("{}: {reason}", testlog::ABORTED), End::Aborted(reason))
        }
    };
    let last = format!("# {word} | picos: CPU {}C, GPU {}C {:.0}W", peaks.cpu_c, peaks.gpu_c, peaks.gpu_w);
    say(&format!("\n{last}\n"));
    test.log.line(&last).with_context(|| format!("o fim não foi gravado em {}", test.log.path.display()))?;
    Ok(Outcome { log: test.log.path.clone(), end, peaks })
}

/// What a phase takes besides the CPU and the GPU, measured right before it.
#[derive(Default)]
struct Extra {
    ram: Option<u64>,
    ssd: Option<PathBuf>,
}

enum Stop {
    Interrupted,
    Abort(String),
}

impl<E: Into<anyhow::Error>> From<E> for Stop {
    fn from(e: E) -> Self {
        Self::Abort(format!("{:#}", e.into()))
    }
}

struct Test<'r, 'w> {
    rig: Rig<'r>,
    limits: Limits,
    log: Log,
    tz: TimeZone,
    peaks: Option<Peaks>,
    watchdog: &'w Watchdog,
    load: Children<'w>,
}

impl Test<'_, '_> {
    fn phases(&mut self) -> Result<(), Stop> {
        for phase in self.rig.plan.phases.clone() {
            let extra = match self.extra(&phase) {
                Ok(extra) => extra,
                Err(why) => {
                    say(&format!("\n== {}: {why}\n", phase.name));
                    self.mark(&format!("{} {}: {why}", testlog::SKIPPED, phase.name))?;
                    continue;
                }
            };
            self.mark(&format!("{} {}", testlog::STARTING, phase.name))?;
            say(&format!("\n== {} ({}s)\n", phase.name, phase.seconds));
            if let Some(bytes) = extra.ram {
                self.mark(&format!("{} {}: até {} de RAM", testlog::AMOUNT, phase.name, gigabytes(bytes)))?;
            }
            if extra.ssd.is_some() {
                let (file, budget) = (gigabytes(disk::FILE), gigabytes(disk::BUDGET));
                self.mark(&format!("{} {}: arquivo de {file}, até {budget} gravados", testlog::AMOUNT, phase.name))?;
            }
            self.phase(&phase, &extra)?;
            self.mark(&format!("{} {}", testlog::RELEASING, phase.name))?;
            self.load.stop();
            self.mark(&format!("{} {}", testlog::END, phase.name))?;
        }
        Ok(())
    }

    /// The error says why the phase cannot run on this machine right now.
    fn extra(&self, phase: &Phase) -> Result<Extra, String> {
        let ram = phase.ram.then(|| self.rig.room.ram()).transpose()?;
        let ssd = phase.ssd.then(|| self.rig.room.ssd()).transpose()?;
        Ok(Extra { ram, ssd })
    }

    fn phase(&mut self, phase: &Phase, extra: &Extra) -> Result<(), Stop> {
        self.apply(phase, extra)?;
        let mut on = true;
        let start = self.rig.clock.elapsed();
        let mut switched = start;
        while self.since(start) < Duration::from_secs(phase.seconds.into()) {
            self.wait(SECOND)?;
            self.watchdog.beat();
            let sample = Sample::from_reading(&self.rig.source.read());
            let sample = sample.map_err(|missing| Stop::Abort(format!("sem leitura de {missing}")))?;
            let verdict = sample.verdict(self.limits);
            if verdict.is_err() {
                // Before the log: a cut-off does not wait for the disk.
                self.load.stop();
            }
            self.record(phase.name, &sample, self.since(start))?;
            verdict.map_err(Stop::Abort)?;
            self.check_control()?;
            if let Some(reason) = self.load.dead() {
                // Ctrl+C reaches the generators too, and they may die just before our own signal arrives.
                self.wait(4 * SLICE)?;
                return Err(Stop::Abort(reason.into()));
            }
            if phase.toggles && self.since(switched) >= TOGGLE {
                self.mark(&format!("{} load", if on { testlog::RELEASING } else { testlog::APPLYING }))?;
                if on {
                    self.load.stop()
                } else {
                    self.apply(phase, extra)?
                }
                on = !on;
                switched = self.rig.clock.elapsed();
            }
        }
        Ok(())
    }

    fn apply(&mut self, phase: &Phase, extra: &Extra) -> Result<(), Stop> {
        self.check_control()?;
        if phase.cpu {
            self.load.launch(self.rig.launcher.cpu(self.rig.plan.threads))?;
        }
        if phase.gpu > 0.0 {
            self.load.launch(self.rig.launcher.gpu(phase.gpu))?;
        }
        if let Some(bytes) = extra.ram {
            self.load.launch(self.rig.launcher.ram(bytes))?;
        }
        if let Some(dir) = &extra.ssd {
            self.load.launch(self.rig.launcher.ssd(dir, phase.seconds))?;
        }
        Ok(())
    }

    /// Whether the loop may go on: no signal, and a watchdog that is there and never had to act.
    fn check_control(&self) -> Result<(), Stop> {
        if signals::pending() {
            Err(Stop::Interrupted)
        } else if self.watchdog.fired() {
            let limit = self.rig.max_silence.as_secs();
            Err(Stop::Abort(format!("leitura ou gravação parada por mais de {limit} s, o vigia soltou a carga")))
        } else if !self.watchdog.alive() {
            Err(Stop::Abort("o vigia parou".into()))
        } else {
            Ok(())
        }
    }

    fn wait(&self, time: Duration) -> Result<(), Stop> {
        let start = self.rig.clock.elapsed();
        loop {
            if signals::pending() {
                return Err(Stop::Interrupted);
            }
            let left = time.saturating_sub(self.since(start));
            if left.is_zero() {
                return Ok(());
            }
            self.rig.clock.sleep(left.min(SLICE));
        }
    }

    fn since(&self, start: Duration) -> Duration {
        self.rig.clock.elapsed().saturating_sub(start)
    }

    fn now(&self) -> String {
        time::format(self.rig.clock.wall(), &self.tz)
    }

    fn mark(&mut self, text: &str) -> io::Result<()> {
        let line = format!("# {} {text}", self.now());
        self.log.line(&line)
    }

    fn record(&mut self, phase: &str, s: &Sample, at: Duration) -> io::Result<()> {
        let new = s.peaks();
        self.peaks = Some(self.peaks.map_or(new, |p| Peaks {
            cpu_c: p.cpu_c.max(new.cpu_c),
            gpu_c: p.gpu_c.max(new.gpu_c),
            gpu_w: p.gpu_w.max(new.gpu_w),
        }));
        let line = format!("{},{phase},{}", self.now(), s.columns());
        self.log.line(&line)?;
        say(&format!(
            "\r{:4}s CPU {}C  GPU {}C {:.0}W {}%  NVMe {}C   ",
            at.as_secs(),
            s.cpu_c,
            s.gpu_c,
            s.gpu_w,
            s.gpu_use,
            s.ssd_c
        ));
        Ok(())
    }
}

/// A reading with everything the cut-offs and the log need.
struct Sample {
    cpu_c: i64,
    ssd_c: i64,
    gpu_c: i64,
    gpu_w: f64,
    gpu_use: i64,
    power_brake: bool,
    apu_w: Option<i64>,
    ram_mb: Option<i64>,
    ssd_read_kbs: Option<i64>,
    ssd_written_kbs: Option<i64>,
    gpu_limit_w: Option<f64>,
    power_source: Option<PowerSource>,
}

impl Sample {
    /// The error names what is missing. Only what protects nothing may be absent: APU power, RAM in use, disk rates,
    /// the power limit of the card, the power source.
    fn from_reading(r: &Reading) -> Result<Self, String> {
        // NaN would turn into 0 and pass every cut-off.
        let whole = |v: Option<f64>| v.filter(|v| v.is_finite()).map(|v| v as i64);
        let gpu = r.gpu.as_ref();
        let found = (
            whole(r.cpu_c),
            whole(r.ssd_c),
            gpu.map(|g| g.temp_c),
            gpu.and_then(|g| g.power_w).filter(|w| w.is_finite()),
            gpu.and_then(|g| g.use_pct),
            gpu.and_then(|g| g.reasons),
        );
        if let (Some(cpu_c), Some(ssd_c), Some(gpu_c), Some(gpu_w), Some(gpu_use), Some(reasons)) = found {
            let power_brake = reasons & HW_POWER_BRAKE != 0;
            return Ok(Self {
                cpu_c,
                ssd_c,
                gpu_c,
                gpu_w,
                gpu_use,
                power_brake,
                apu_w: whole(r.apu_w),
                ram_mb: r.ram_mb,
                ssd_read_kbs: r.ssd_read_kbs,
                ssd_written_kbs: r.ssd_written_kbs,
                gpu_limit_w: gpu.and_then(|g| g.power_limit_w),
                power_source: r.power_source,
            });
        }
        let mut missing = Vec::new();
        for (absent, name) in [
            (found.0.is_none(), "temperatura da CPU"),
            (found.1.is_none(), "temperatura do SSD"),
            (found.2.is_none(), "GPU NVIDIA"),
            (gpu.is_some() && found.3.is_none(), "potência da GPU"),
            (gpu.is_some() && found.4.is_none(), "uso da GPU"),
            (gpu.is_some() && found.5.is_none(), "freio de energia da GPU"),
        ] {
            if absent {
                missing.push(name);
            }
        }
        Err(missing.join(", "))
    }

    /// The CPU and the SSD stop at the limit, and the GPU only above it.
    fn verdict(&self, limits: Limits) -> Result<(), String> {
        let (cpu, ssd, gpu) = (limits.cpu_c, limits.ssd_c, limits.gpu_c);
        if self.cpu_c >= cpu.into() {
            Err(format!("CPU chegou a {}C (limite {cpu})", self.cpu_c))
        } else if self.ssd_c >= ssd.into() {
            Err(format!("SSD chegou a {}C (limite {ssd})", self.ssd_c))
        } else if self.gpu_c > gpu.into() {
            Err(format!("GPU passou do limite: {}C (maximo {gpu})", self.gpu_c))
        } else if self.power_brake {
            Err("GPU sinalizou power brake".into())
        } else {
            Ok(())
        }
    }

    fn peaks(&self) -> Peaks {
        Peaks { cpu_c: self.cpu_c, gpu_c: self.gpu_c, gpu_w: self.gpu_w }
    }

    /// The columns of `testlog::HEADER` after `time,phase`. `{:?}` keeps the `.0` that whole watts have in older logs.
    fn columns(&self) -> String {
        let watts = (self.gpu_w * 100.0).round() / 100.0;
        let brake = if self.power_brake { "Active" } else { "Not Active" };
        let optional = [self.apu_w, self.ram_mb, self.ssd_read_kbs, self.ssd_written_kbs]
            .map(|v| v.map(|v| v.to_string()).unwrap_or_default())
            .join(",");
        let source = self.power_source.map(PowerSource::word).unwrap_or_default();
        let limit = self.gpu_limit_w.map(|w| w.to_string()).unwrap_or_default();
        format!(
            "{},{},{},{watts:?},{},{brake},{optional},{limit},{source}",
            self.cpu_c, self.ssd_c, self.gpu_c, self.gpu_use
        )
    }
}

/// Progress on the terminal. A closed pipe is not a reason to lose the test, and `print!` would panic.
fn say(text: &str) {
    if cfg!(test) {
        return;
    }
    let mut out = io::stdout().lock();
    let _ = out.write_all(text.as_bytes()).and_then(|()| out.flush());
}
