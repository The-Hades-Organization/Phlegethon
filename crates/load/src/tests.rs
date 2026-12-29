//! Fake sensors, a fake clock and `sleep` as the generators: nothing here loads the machine.
use crate::{
    End, Outcome,
    children::{Launcher, exit, tie_to},
    clock::{Clock, System},
    room::Room,
    runner::{self, Plan, Rig},
};
use phlegethon_core::{
    config::{Config, Limits},
    lock::test_running,
    paths::DataDir,
    power::PowerSource,
    testlog::{self, HEADER, PHASES, Phase, id_of},
};
use phlegethon_sensors::{Gpu, HW_POWER_BRAKE, Reading, Source};
use std::{
    cell::{Cell, RefCell},
    fs,
    os::unix::process::ExitStatusExt,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    thread,
    time::{Duration, Instant},
};
use tempfile::TempDir;

const MINUTE: Duration = Duration::from_secs(60);

/// Sleeps cost only `real` each. The wall clock starts on a fixed date.
struct FakeClock {
    at: Cell<Duration>,
    real: Duration,
}

impl FakeClock {
    fn new(real_ms: u64) -> Self {
        Self { at: Cell::default(), real: Duration::from_millis(real_ms) }
    }
}

impl Clock for FakeClock {
    fn elapsed(&self) -> Duration {
        self.at.get()
    }
    fn wall(&self) -> i64 {
        1_798_000_000 + self.at.get().as_secs() as i64
    }
    fn sleep(&self, time: Duration) {
        self.at.set(self.at.get() + time);
        thread::sleep(self.real);
    }
}

/// Notes what was asked for. The process itself writes its PID to a file and then runs `after`.
struct Fake {
    launched: RefCell<Vec<String>>,
    pids: PathBuf,
    after: &'static str,
}

impl Fake {
    fn new(pids: PathBuf, after: &'static str) -> Self {
        Self { launched: RefCell::default(), pids, after }
    }
    fn command(&self, launched: String) -> Command {
        self.launched.borrow_mut().push(launched);
        let mut c = Command::new("sh");
        c.args(["-c", &format!("echo $$ >> \"$0\"; {}", self.after)]).arg(&self.pids);
        c
    }
}

impl Launcher for Fake {
    fn cpu(&self, threads: usize) -> Command {
        self.command(format!("cpu {threads}"))
    }
    fn gpu(&self, duty: f32) -> Command {
        self.command(format!("gpu {duty}"))
    }
    fn ram(&self, bytes: u64) -> Command {
        self.command(format!("ram {bytes}"))
    }
    fn ssd(&self, dir: &Path, seconds: u32) -> Command {
        self.command(format!("ssd {} {seconds}", dir.display()))
    }
}

/// The answers a machine would give about its free RAM and disk.
struct FakeRoom(Result<u64, &'static str>, Result<&'static str, &'static str>);

const PLENTY: FakeRoom = FakeRoom(Ok(3 << 30), Ok("/data"));

impl Room for FakeRoom {
    fn ram(&self) -> Result<u64, String> {
        self.0.map_err(Into::into)
    }
    fn ssd(&self) -> Result<PathBuf, String> {
        self.1.map(Into::into).map_err(Into::into)
    }
}

struct Script<F>(F, usize);

impl<F: FnMut(usize) -> Reading> Source for Script<F> {
    fn read(&mut self) -> Reading {
        self.1 += 1;
        (self.0)(self.1)
    }
}

fn cool() -> Reading {
    let gpu = Gpu {
        temp_c: 47,
        use_pct: Some(8),
        power_w: Some(12.0),
        power_limit_w: Some(142.5),
        reasons: Some(4),
        ..Gpu::default()
    };
    Reading {
        cpu_c: Some(52.9),
        ssd_c: Some(41.2),
        apu_w: Some(19.8),
        gpu: Some(gpu),
        ram_mb: Some(3900),
        ssd_written_kbs: Some(120),
        power_source: Some(PowerSource::Ac),
        ..Reading::default()
    }
}

fn with_gpu(change: impl Fn(&mut Gpu)) -> Reading {
    let mut r = cool();
    change(r.gpu.as_mut().unwrap());
    r
}

fn loaded(seconds: u32) -> Plan {
    Plan { phases: vec![Phase { name: "sample", seconds, cpu: true, gpu: 1.0, ..Phase::IDLE }], threads: 3 }
}

struct Bench {
    dir: TempDir,
    data: DataDir,
    limits: Limits,
    after: &'static str,
    real_ms: u64,
    silence: Duration,
    room: FakeRoom,
}

impl Bench {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let data = DataDir::new(dir.path().join("data"));
        let limits = Limits::default();
        Self { dir, data, limits, after: "exec sleep 1000", real_ms: 0, silence: MINUTE, room: PLENTY }
    }
    fn pid_file(&self) -> PathBuf {
        self.dir.path().join("pids")
    }
    fn run(&self, plan: Plan, script: impl FnMut(usize) -> Reading) -> anyhow::Result<Outcome> {
        self.run_and_list(plan, script).map(|(out, _)| out)
    }
    /// Also returns the generators asked for, in order.
    fn run_and_list(&self, plan: Plan, script: impl FnMut(usize) -> Reading) -> anyhow::Result<(Outcome, Vec<String>)> {
        let launcher = Fake::new(self.pid_file(), self.after);
        let rig = Rig {
            source: &mut Script(script, 0),
            launcher: &launcher,
            clock: &FakeClock::new(self.real_ms),
            room: &self.room,
            plan,
            max_silence: self.silence,
        };
        let out = runner::run(&self.data, self.limits, rig)?;
        Ok((out, launcher.launched.into_inner()))
    }
    /// Runs, checks that no generator survived, and returns the reason of the abort.
    fn aborts(&self, script: impl FnMut(usize) -> Reading) -> String {
        let out = self.run(loaded(30), script).unwrap();
        assert!(!test_running(&self.data));
        assert!(pids(&self.pid_file()).iter().all(|p| !running(*p)));
        let End::Aborted(reason) = out.end else { panic!("{:?}", out.end) };
        let text = fs::read_to_string(out.log).unwrap();
        assert!(text.lines().last().unwrap().starts_with(&format!("# ABORTED: {reason} | picos: CPU ")), "{text}");
        reason
    }
}

fn pids(file: &Path) -> Vec<u32> {
    let text = fs::read_to_string(file).unwrap_or_default();
    text.lines().filter_map(|l| l.parse().ok()).collect()
}

/// A zombie does not count: it is dead, only not waited for yet.
fn running(pid: u32) -> bool {
    let stat = fs::read_to_string(format!("/proc/{pid}/stat")).unwrap_or_default();
    stat.rsplit(") ").next().is_some_and(|s| !s.is_empty() && !s.starts_with(['Z', 'X']))
}

fn wait_for(what: &str, condition: impl Fn() -> bool) {
    let start = Instant::now();
    while !condition() {
        assert!(start.elapsed() < Duration::from_secs(20), "timed out: {what}");
        thread::sleep(Duration::from_millis(10));
    }
}

#[test]
fn the_full_test_writes_the_log_the_panel_reads() {
    let b = Bench::new();
    let plan = Plan { threads: 4, ..Plan::full() };
    let (out, launched) =
        b.run_and_list(plan, |i| if i == 200 { Reading { cpu_c: Some(79.9), ..cool() } } else { cool() }).unwrap();
    assert_eq!(out.end, End::Done);
    assert!(id_of(out.log.file_name().unwrap().to_str().unwrap()).is_some());
    let text = fs::read_to_string(&out.log).unwrap();
    assert!(text.starts_with(&format!("{HEADER}\n# ")) && text.ends_with("W\n"));
    assert_eq!(text.lines().last(), Some("# DONE | picos: CPU 79C, GPU 47C 12W"));

    let marks: Vec<&str> = text.lines().filter_map(|l| l.strip_prefix("# ")?.get(20..)).collect();
    let mut expected = Vec::new();
    for p in PHASES {
        expected.push(format!("STARTING {}", p.name));
        if p.ram {
            expected.push("LOAD ram: até 3,0 GB de RAM".into());
        }
        if p.ssd {
            expected.push("LOAD ssd: arquivo de 2,0 GB, até 16,0 GB gravados".into());
        }
        if p.toggles {
            // Every 5 s for 120 s, starting with the load on.
            expected.extend((0..24).map(|i| if i % 2 == 0 { "RELEASING load" } else { "APPLYING load" }.into()));
        }
        expected.extend([format!("RELEASING {}", p.name), format!("END {}", p.name)]);
    }
    assert_eq!(marks[..marks.len() - 1], expected);

    let rows: Vec<&str> = text.lines().skip(1).filter(|l| !l.starts_with('#')).collect();
    assert_eq!(rows.len(), PHASES.iter().map(|p| p.seconds as usize).sum::<usize>());
    assert_eq!(rows[0].get(19..), Some(",idle,52,41,47,12.0,8,Not Active,19,3900,,120,142.5,ac"));

    let mut expected = vec!["cpu 4", "gpu 0.5", "gpu 1"];
    // cpu+gpu, then bursts: once at the start and 12 times back on.
    expected.extend(["cpu 4", "gpu 1"].repeat(14));
    expected.extend(["ram 3221225472", "ssd /data 120"]);
    assert_eq!(launched, expected);
    assert!(pids(&b.pid_file()).iter().all(|p| !running(*p)));
}

#[test]
fn the_log_follows_the_power_source_and_a_missing_one_stops_nothing() {
    let b = Bench::new();
    let source = |i: usize| match i {
        0..=3 => Some(PowerSource::Ac),
        4 => None,
        _ => Some(PowerSource::Battery),
    };
    let out = b.run(loaded(6), |i| Reading { power_source: source(i), ..cool() }).unwrap();
    assert_eq!(out.end, End::Done);
    let text = fs::read_to_string(out.log).unwrap();
    let sources: Vec<&str> =
        text.lines().filter(|l| l.contains(",sample,")).filter_map(|l| l.rsplit(',').next()).collect();
    assert_eq!(sources, ["ac", "ac", "", "battery", "battery", "battery"]);
}

#[test]
fn the_validation_is_short_and_light() {
    let b = Bench::new();
    let (out, launched) = b.run_and_list(Plan::validation(), |_| cool()).unwrap();
    let text = fs::read_to_string(out.log).unwrap();
    assert_eq!(text.lines().filter(|l| l.contains(",validation,")).count(), 8);
    assert_eq!(launched, ["cpu 1", "gpu 0.1"]);
}

#[test]
fn each_sensor_cuts_at_its_own_limit() {
    let b = Bench::new();
    let at = |r: Reading| move |i: usize| if i < 4 { cool() } else { r };
    assert_eq!(b.aborts(at(Reading { cpu_c: Some(90.0), ..cool() })), "CPU chegou a 90C (limite 90)");
    let b = Bench::new();
    assert_eq!(b.aborts(at(Reading { ssd_c: Some(80.0), ..cool() })), "SSD chegou a 80C (limite 80)");
    let b = Bench::new();
    assert_eq!(b.aborts(at(with_gpu(|g| g.temp_c = 91))), "GPU passou do limite: 91C (maximo 90)");
    let b = Bench::new();
    assert_eq!(b.aborts(at(with_gpu(|g| g.reasons = Some(HW_POWER_BRAKE | 4)))), "GPU sinalizou power brake");
}

#[test]
fn just_below_the_limits_the_test_goes_on() {
    let mut r = with_gpu(|g| g.temp_c = 90);
    (r.cpu_c, r.ssd_c) = (Some(89.9), Some(79.9));
    assert_eq!(Bench::new().run(loaded(5), |_| r).unwrap().end, End::Done);
}

#[test]
fn a_config_lowers_the_cut_off_and_cannot_raise_it() {
    let hot = |i: usize| if i < 3 { cool() } else { Reading { cpu_c: Some(90.0), ..cool() } };
    let lower = Limits { cpu_c: 50, gpu_c: 90, ssd_c: 80 };
    assert_eq!(Bench { limits: lower.effective(), ..Bench::new() }.aborts(hot), "CPU chegou a 52C (limite 50)");
    let config = Config { limits: Limits { cpu_c: 200, gpu_c: 200, ssd_c: 200 }, ..Config::default() };
    let limits = config.limits.effective();
    assert_eq!(Bench { limits, ..Bench::new() }.aborts(hot), "CPU chegou a 90C (limite 90)");
}

/// Every way a sensor the cut-offs depend on can be missing.
fn broken() -> [(Reading, &'static str); 7] {
    [
        (Reading { cpu_c: None, ..cool() }, "temperatura da CPU"),
        (Reading { cpu_c: Some(f64::NAN), ..cool() }, "temperatura da CPU"),
        (Reading { ssd_c: None, ..cool() }, "temperatura do SSD"),
        (Reading { gpu: None, ..cool() }, "GPU NVIDIA"),
        (with_gpu(|g| g.reasons = None), "freio de energia da GPU"),
        (with_gpu(|g| g.power_w = None), "potência da GPU"),
        (with_gpu(|g| g.use_pct = None), "uso da GPU"),
    ]
}

#[test]
fn a_missing_sensor_refuses_to_start() {
    for (reading, name) in broken() {
        let b = Bench::new();
        let e = b.run(loaded(5), |_| reading).unwrap_err().to_string();
        assert!(e.contains(name), "{e}");
        assert!(!b.data.logs().exists() && !b.pid_file().exists(), "{name}: nothing may start");
        assert!(!test_running(&b.data));
    }
}

#[test]
fn a_sensor_that_fails_midway_aborts() {
    for (reading, name) in broken() {
        let reason = Bench::new().aborts(|i| if i < 4 { cool() } else { reading });
        assert_eq!(reason, format!("sem leitura de {name}"));
    }
}

#[test]
fn the_apu_power_is_optional() {
    let b = Bench::new();
    let out = b.run(loaded(2), |_| Reading { apu_w: None, ..cool() }).unwrap();
    assert_eq!(out.end, End::Done);
    assert!(fs::read_to_string(out.log).unwrap().contains(",Not Active,,3900,,120,142.5,ac\n"));
}

#[test]
fn a_generator_that_dies_or_never_starts_aborts() {
    let b = Bench { after: "exit 1", real_ms: 2, ..Bench::new() };
    assert_eq!(b.aborts(|_| cool()), "um gerador de carga morreu");

    struct Missing;
    impl Launcher for Missing {
        fn cpu(&self, _: usize) -> Command {
            let mut c = Command::new("sleep");
            c.arg("1000");
            c
        }
        fn gpu(&self, _: f32) -> Command {
            Command::new("/nonexistent/burner")
        }
        fn ram(&self, _: u64) -> Command {
            unreachable!()
        }
        fn ssd(&self, _: &Path, _: u32) -> Command {
            unreachable!()
        }
    }
    let b = Bench::new();
    let rig = Rig {
        source: &mut Script(|_| cool(), 0),
        launcher: &Missing,
        clock: &FakeClock::new(0),
        room: &PLENTY,
        plan: loaded(5),
        max_silence: MINUTE,
    };
    let out = runner::run(&b.data, b.limits, rig).unwrap();
    assert!(matches!(out.end, End::Aborted(r) if r.starts_with("um gerador de carga não iniciou")));
}

#[test]
fn a_phase_without_room_is_skipped_with_the_reason_and_the_test_goes_on() {
    let b = Bench { room: FakeRoom(Err("só há 1,0 GB de RAM livres"), Err("disco cheio")), ..Bench::new() };
    let (out, launched) = b.run_and_list(Plan::full(), |_| cool()).unwrap();
    assert_eq!(out.end, End::Done);
    let text = fs::read_to_string(out.log).unwrap();
    assert!(text.contains(&format!(" {} ram: só há 1,0 GB de RAM livres\n", testlog::SKIPPED)), "{text}");
    assert!(text.contains(" SKIPPING ssd: disco cheio\n") && text.contains(",cooldown,"));
    assert!(!text.contains(",ram,") && !text.contains(",ssd,") && !text.contains("STARTING ram"));
    assert!(launched.iter().all(|l| l.starts_with("cpu") || l.starts_with("gpu")));
}

#[test]
fn data_read_back_wrong_or_a_full_disk_aborts_with_its_own_reason() {
    for (after, reason) in [
        ("exit 10", "a RAM devolveu um dado diferente do gravado"),
        ("exit 11", "o SSD devolveu um dado diferente do gravado"),
        ("exit 12", "o SSD falhou ao ler ou gravar"),
        ("exit 13", "o espaço livre no disco ficou baixo"),
    ] {
        let b = Bench { after, real_ms: 2, ..Bench::new() };
        assert_eq!(b.aborts(|_| cool()), reason);
    }
    assert_eq!([exit::RAM_MISMATCH, exit::SSD_MISMATCH, exit::SSD_ERROR, exit::SSD_FULL], [10, 11, 12, 13]);
}

#[test]
fn a_panic_in_a_sensor_releases_the_load_and_finishes_the_log() {
    let reason = Bench::new().aborts(|i| if i < 4 { cool() } else { panic!("sensor bug") });
    assert_eq!(reason, "erro interno do programa");
}

#[test]
fn the_watchdog_kills_the_load_while_the_loop_is_stuck() {
    let b = Bench { silence: Duration::from_millis(400), real_ms: 1, ..Bench::new() };
    let file = b.pid_file();
    let reason = b.aborts(|i| {
        if i == 4 {
            wait_for("two generators", || pids(&file).len() == 2);
            assert!(pids(&file).iter().all(|p| running(*p)));
            // The loop is in here, holding everything it ever holds, and the load has to die anyway.
            wait_for("the watchdog", || pids(&file).iter().all(|p| !running(*p)));
        }
        cool()
    });
    assert!(reason.contains("o vigia soltou a carga"), "{reason}");
}

#[test]
fn only_one_test_at_a_time() {
    let b = Bench::new();
    assert!(!test_running(&b.data));
    let out = b.run(loaded(3), |i| {
        if i == 3 {
            assert!(test_running(&b.data));
            let pid = fs::read_to_string(b.data.test_lock()).unwrap();
            assert_eq!(pid.trim(), std::process::id().to_string());
            let e = b.run(loaded(3), |_| cool()).unwrap_err().to_string();
            assert!(e.contains("já existe um teste de carga"), "{e}");
            assert_eq!(fs::read_to_string(b.data.test_lock()).unwrap(), pid, "the refused one must not touch the PID");
        }
        cool()
    });
    assert_eq!(out.unwrap().end, End::Done);
    assert!(!test_running(&b.data));
    assert_eq!(fs::read_dir(b.data.logs()).unwrap().count(), 1);
}

#[test]
fn a_lock_held_for_an_instant_does_not_refuse_the_test() {
    let b = Bench::new();
    fs::create_dir_all(b.data.root()).unwrap();
    let probe = fs::File::create(b.data.test_lock()).unwrap();
    probe.try_lock().unwrap();
    let held = thread::spawn(move || {
        thread::sleep(Duration::from_millis(300));
        probe.unlock().unwrap();
    });
    assert_eq!(b.run(loaded(2), |_| cool()).unwrap().end, End::Done);
    held.join().unwrap();
}

#[test]
fn a_lock_that_stays_held_refuses_the_test() {
    let b = Bench::new();
    fs::create_dir_all(b.data.root()).unwrap();
    let other = fs::File::create(b.data.test_lock()).unwrap();
    other.try_lock().unwrap();
    let start = Instant::now();
    let e = b.run(loaded(2), |_| cool()).unwrap_err().to_string();
    assert!(e.contains("já existe um teste de carga"), "{e}");
    assert!(start.elapsed() >= Duration::from_millis(900));
    assert!(!b.data.logs().exists() && !b.pid_file().exists(), "nothing may start");
}

#[test]
fn a_child_whose_runner_is_already_gone_does_not_start() {
    let mut c = Command::new("sleep");
    tie_to(c.arg("1000"), 1);
    assert_eq!(c.spawn().unwrap_err().raw_os_error(), Some(libc::ESRCH));
}

/// Not a test: the runner as a separate process, for the tests that signal or kill it.
#[test]
#[ignore = "helper of the tests below"]
fn runner_process() {
    let Some(dir) = std::env::var_os("PHLEGETHON_TEST_DIR").map(PathBuf::from) else { return };
    let stuck = std::env::var_os("PHLEGETHON_TEST_STUCK").is_some();
    let rig = Rig {
        source: &mut Script(
            |i| {
                if stuck && i == 2 {
                    fs::write(dir.join("stuck"), "").unwrap();
                    wait_for("the load to be released", || pids(&dir.join("pids")).iter().all(|p| !running(*p)));
                }
                cool()
            },
            0,
        ),
        launcher: &Fake::new(dir.join("pids"), "exec sleep 1000"),
        clock: &System::default(),
        room: &PLENTY,
        plan: loaded(60),
        max_silence: MINUTE,
    };
    runner::run(&DataDir::new(dir.join("data")), Limits::default(), rig).unwrap();
}

/// Starts it, waits for both generators and `ready`, sends `signal` and returns the log after everything is gone.
fn signal_runner(signal: libc::c_int, stuck: bool) -> (std::process::ExitStatus, String) {
    let b = Bench::new();
    let mut c = Command::new(std::env::current_exe().unwrap());
    c.args(["--exact", "tests::runner_process", "--ignored"]).env("PHLEGETHON_TEST_DIR", b.dir.path());
    if stuck {
        c.env("PHLEGETHON_TEST_STUCK", "1");
    }
    tie_to(&mut c, std::process::id());
    let mut child = c.stdout(Stdio::null()).stderr(Stdio::null()).spawn().unwrap();
    let log = || {
        let file = fs::read_dir(b.data.logs()).ok()?.next()?.ok()?.path();
        fs::read_to_string(file).ok()
    };
    wait_for("two generators", || pids(&b.pid_file()).len() == 2);
    wait_for("the loop", || {
        if stuck { b.dir.path().join("stuck").exists() } else { log().is_some_and(|t| t.contains(",sample,")) }
    });
    let children = pids(&b.pid_file());
    assert!(test_running(&b.data) && children.iter().all(|p| running(*p)));
    // SAFETY: a signal to a child of ours that was not waited for yet.
    assert_eq!(unsafe { libc::kill(child.id() as i32, signal) }, 0);
    let status = child.wait().unwrap();
    wait_for("the generators to die", || children.iter().all(|p| !running(*p)));
    assert!(!test_running(&b.data));
    (status, log().unwrap())
}

#[test]
fn the_signals_release_the_load_and_are_recorded() {
    for signal in [libc::SIGINT, libc::SIGTERM, libc::SIGHUP] {
        let (status, log) = signal_runner(signal, false);
        assert!(status.success(), "{signal}: {status}");
        let last = log.lines().last().unwrap();
        assert_eq!(last, "# INTERRUPTED pelo usuario | picos: CPU 52C, GPU 47C 12W", "{signal}");
    }
}

#[test]
fn a_signal_releases_the_load_even_with_the_loop_stuck() {
    let (status, log) = signal_runner(libc::SIGTERM, true);
    assert!(status.success(), "{status}");
    assert!(log.lines().last().unwrap().starts_with("# INTERRUPTED"), "{log}");
}

#[test]
fn killing_the_runner_kills_the_load_and_leaves_the_log_without_an_end() {
    let (status, log) = signal_runner(libc::SIGKILL, false);
    assert_eq!(status.signal(), Some(libc::SIGKILL));
    assert!(log.contains(",sample,") && !log.contains("picos"), "{log}");
}
