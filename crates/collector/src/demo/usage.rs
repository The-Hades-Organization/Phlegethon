//! Ordinary days: what was open, and what the sensors would have shown meanwhile.
use super::{Week, timestamp, weather::air};

struct Program {
    name: &'static str,
    /// `None` for an idle machine.
    category: Option<&'static str>,
    cpu_use: f64,
    cpu_w: f64,
    gpu_use: f64,
    gpu_w: f64,
    ram_mb: f64,
    disk_kbs: f64,
    /// How much the disk traffic heats the SSD, in °C.
    ssd_heat: f64,
}

impl Program {
    fn is_game(&self) -> bool {
        self.category == Some("game")
    }
}

const fn program(name: &'static str, category: Option<&'static str>, v: [f64; 7]) -> Program {
    let [cpu_use, cpu_w, gpu_use, gpu_w, ram_mb, disk_kbs, ssd_heat] = v;
    Program { name, category, cpu_use, cpu_w, gpu_use, gpu_w, ram_mb, disk_kbs, ssd_heat }
}

const IDLE: Program = program("Sem uso", None, [3.0, 9.0, 5.0, 14.0, 3600.0, 30.0, 3.0]);
const BROWSER: Program = program("firefox", Some("browser"), [14.0, 17.0, 12.0, 24.0, 5600.0, 400.0, 5.0]);
const EDITOR: Program = program("dev.zed.Zed", Some("dev"), [26.0, 24.0, 8.0, 20.0, 7900.0, 1500.0, 7.0]);
const RIVALS: Program = program("Marvel Rivals", Some("game"), [62.0, 46.0, 93.0, 138.0, 11600.0, 9000.0, 18.0]);
const THIEVES: Program = program("Sea of Thieves", Some("game"), [48.0, 40.0, 88.0, 128.0, 9800.0, 6000.0, 15.0]);
const LAMB: Program = program("Cult of the Lamb", Some("game"), [22.0, 24.0, 38.0, 62.0, 6700.0, 900.0, 8.0]);

/// Hour, minute, duration in minutes, program.
type Slot = (i8, i8, i64, &'static Program);

const DAYS: [(i8, &[Slot]); 7] = [
    // The machine goes down at the end of this day.
    (CRASH_DAY, &[(9, 0, 95, &EDITOR), (10, 35, 40, &BROWSER), (14, 0, 30, &IDLE), (14, 30, 75, &RIVALS)]),
    (23, &[(8, 30, 35, &IDLE), (9, 5, 160, &EDITOR), (13, 30, 60, &BROWSER), (19, 0, 110, &LAMB)]),
    (24, &[(9, 0, 40, &IDLE), (9, 40, 70, &BROWSER), (15, 0, 130, &RIVALS), (17, 10, 30, &IDLE)]),
    (25, &[(13, 0, 45, &IDLE), (13, 45, 150, &THIEVES), (16, 15, 60, &BROWSER), (18, 0, 140, &RIVALS)]),
    (26, &[(10, 0, 30, &IDLE), (10, 30, 50, &BROWSER), (16, 0, 95, &LAMB)]),
    (
        27,
        &[(9, 0, 35, &IDLE), (9, 35, 45, &BROWSER), (14, 0, 190, &RIVALS), (17, 10, 80, &THIEVES), (18, 30, 25, &IDLE)],
    ),
    (28, &[(8, 30, 40, &IDLE), (9, 10, 120, &EDITOR), (13, 30, 30, &BROWSER), (14, 0, 105, &RIVALS)]),
];
const CRASH_DAY: i8 = 22;

/// Heat that the cooler leaves behind, in °C/W, before and after the cleaning.
const fn cpu_resistance(day: i8) -> f64 {
    if day == 22 { 0.92 } else { 0.66 }
}

const fn ssd_factor(day: i8) -> f64 {
    if day < 27 { 1.0 } else { 1.38 }
}

struct Session {
    start: i64,
    end: i64,
    program: &'static Program,
}

pub fn write(week: &mut Week) -> anyhow::Result<()> {
    for (day, slots) in DAYS {
        for boot in boots(day, slots, week)? {
            let (Some(first), Some(last)) = (boot.first(), boot.last()) else { continue };
            week.boot(first.start - 40, last.end, day == CRASH_DAY && last.program.is_game())?;
            let mut temperatures = None;
            for session in &boot {
                record_use(week, session)?;
                sensors(week, day, session, &mut temperatures)?;
            }
        }
    }
    Ok(())
}

/// Sessions less than 5 min apart belong to the same boot.
fn boots(day: i8, slots: &[Slot], week: &Week) -> anyhow::Result<Vec<Vec<Session>>> {
    let mut boots: Vec<Vec<Session>> = Vec::new();
    for &(hour, minute, minutes, program) in slots {
        let start = timestamp(day, hour, minute, 0, week.tz)?;
        let session = Session { start, end: start + minutes * 60, program };
        match boots.last_mut() {
            Some(boot) if boot.last().is_some_and(|s| start - s.end < 300) => boot.push(session),
            _ => boots.push(vec![session]),
        }
    }
    Ok(boots)
}

fn record_use(week: &mut Week, s: &Session) -> rusqlite::Result<()> {
    let Some(category) = s.program.category else { return Ok(()) };
    let mut focus = week.db.prepare_cached("insert into usage values(?,?,?,?)")?;
    if !s.program.is_game() {
        return focus.execute((s.start, s.end, s.program.name, category)).map(|_| ());
    }
    week.db.execute("insert into open_app values(?,?,?)", (s.start, s.end, s.program.name))?;
    // Plays for about 25 min, then looks at the browser for a few with the game still open.
    let mut t = s.start;
    while t < s.end {
        let paused = s.end.min(t + week.random.between(18, 32) * 60);
        focus.execute((t, paused, s.program.name, category))?;
        t = s.end.min(paused + week.random.between(3, 6) * 60);
        if t > paused {
            focus.execute((paused, t, BROWSER.name, BROWSER.category))?;
        }
    }
    Ok(())
}

/// `temperatures` are those of CPU, GPU and SSD, which carry over from one program to the next.
fn sensors(week: &mut Week, day: i8, s: &Session, temperatures: &mut Option<[f64; 3]>) -> anyhow::Result<()> {
    let p = s.program;
    for ts in (s.start..s.end).step_by(60) {
        let room = air(ts, week.tz) * 0.55 + 11.0;
        let swing = if p.is_game() { 0.82 + 0.18 * (ts as f64 / 700.0).sin() } else { 1.0 };
        let cpu_w = week.random.gauss(p.cpu_w * swing, 2.0).max(5.0);
        let gpu_w = week.random.gauss(p.gpu_w * swing, 5.0).clamp(9.0, 168.0);
        let target = [
            room + 9.0 + cpu_w * cpu_resistance(day) + gpu_w * 0.055,
            room + 5.0 + gpu_w * 0.235,
            room + 6.0 + p.ssd_heat * ssd_factor(day),
        ];
        // An idle machine was just turned on and is still cold.
        let start = if p.category.is_some() { target } else { target.map(|t| t - 6.0) };
        let mut now = temperatures.unwrap_or(start);
        for ((t, target), speed) in now.iter_mut().zip(target).zip([0.45, 0.3, 0.07]) {
            *t += (target - *t) * speed;
        }
        *temperatures = Some(now);
        let [cpu, gpu, ssd] = now.map(|t| t + week.random.gauss(0.0, 0.4));
        let cpu_use = week.random.gauss(p.cpu_use, 4.0).clamp(1.0, 99.0);
        let gpu_use = week.random.gauss(p.gpu_use * swing, 4.0).clamp(0.0, 99.0);
        let averages = [
            cpu,
            cpu_use,
            1800.0 + cpu_use * 25.0,
            cpu_w,
            gpu,
            gpu_use,
            gpu_w,
            300.0 + gpu_use * 15.0,
            400.0 + gpu_use * 60.0,
            if gpu < 50.0 { 0.0 } else { ((gpu - 40.0) * 1.7).min(80.0) },
            1.0,
            ssd,
            week.random.gauss(p.disk_kbs, p.disk_kbs / 4.0).abs(),
            week.random.gauss(p.disk_kbs / 3.0, p.disk_kbs / 9.0).abs(),
            week.random.gauss(p.ram_mb, 90.0),
            (p.ram_mb - 9000.0).max(0.0) * 1.1,
        ];
        let peaks = [
            cpu + 2.5,
            (cpu_use + 12.0).min(100.0),
            cpu_w + 9.0,
            gpu + 1.0,
            (gpu_use + 6.0).min(100.0),
            (gpu_w + 9.0).min(170.0),
            ssd + 0.5,
            p.ram_mb + 220.0,
        ];
        week.minute(ts, 12, averages, peaks)?;
    }
    Ok(())
}
