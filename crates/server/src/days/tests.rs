use super::*;
use crate::http::tests::{Fixture, fixture};
use phlegethon_core::db::open_writer;

const DAY: &str = "2026-03-10";

fn start(f: &Fixture, date: &str) -> i64 {
    time::day_bounds(date, &f.app.real.tz).unwrap().0
}

fn writer(f: &Fixture) -> Connection {
    std::fs::create_dir_all(f.app.real.data.root()).unwrap();
    open_writer(&f.app.real.data.database()).unwrap()
}

/// `n` minutes from `ts` with the CPU at `cpu` °C and 5% use; no GPU.
fn measure(db: &Connection, ts: i64, n: i64, cpu: i64) {
    for i in 0..n {
        db.execute(
            "insert into minute(ts,boot,n,cpu_c,max_cpu_c,cpu_use,ssd_c,max_ssd_c) values(?,1,12,?,?,50,400,410)",
            [ts + i * 60, cpu * 10, cpu * 10 + 20],
        )
        .unwrap();
    }
}

fn focus(db: &Connection, start: i64, end: i64, app: &str) {
    db.execute("insert into usage values(?,?,?,'browser')", rusqlite::params![start, end, app]).unwrap();
}

fn opened(db: &Connection, start: i64, end: i64, app: &str) {
    db.execute("insert into open_app values(?,?,?)", rusqlite::params![start, end, app]).unwrap();
}

#[test]
fn an_open_game_owns_the_minute_even_behind_another_window() {
    let f = fixture(true);
    let (db, t) = (writer(&f), start(&f, DAY) + 36000);
    measure(&db, t, 30, 60);
    db.execute("insert into app values('steam_app_1','Some Game')", []).unwrap();
    opened(&db, t, t + 1200, "steam_app_1");
    focus(&db, t, t + 600, "steam_app_1");
    focus(&db, t + 600, t + 1500, "firefox");
    let d = day(&f.app.real, DAY).unwrap().unwrap();
    assert_eq!(d.on_minutes, 30);
    let game = &d.usages[0];
    assert_eq!((game.app.as_str(), game.minutes, game.focus_minutes), ("Some Game", 20.0, 10.0));
    assert_eq!((game.detection, game.total.measured), (Detection::Process, 20));
    assert_eq!(game.focused.as_ref().unwrap().measured, 10);
    assert_eq!(game.background.as_ref().unwrap().measured, 10);
    let browser = &d.usages[1];
    assert_eq!((browser.app.as_str(), browser.minutes, browser.total.measured), ("firefox", 15.0, 5));
    assert_eq!((browser.detection, &browser.focused), (Detection::Focus, &None));
    // Idle excludes the minutes with the game open.
    assert_eq!(d.idle.as_ref().unwrap().minutes, 10);
}

#[test]
fn idle_depends_on_the_limit_of_a_small_card_only() {
    let f = fixture(true);
    let (db, t) = (writer(&f), start(&f, DAY));
    // Ten minutes at 8 W and ten at 29.9 W, with the GPU at 5%.
    measure(&db, t, 20, 60);
    db.execute("update minute set gpu_use=5, gpu_w=iif(ts<?,80,299)", [t + 600]).unwrap();
    let idle = || day(&f.app.real, DAY).unwrap().unwrap().idle.unwrap().minutes;
    assert_eq!(idle(), 20, "without a known limit");
    for (limit, expected) in [(35.0, 10), (90.0, 20), (150.0, 20), (450.0, 20), (0.0, 20)] {
        db.execute("update minute set gpu_limit_w=?*10", [limit]).unwrap();
        assert_eq!(idle(), expected, "{limit} W");
    }
    // Each minute has its own: a laptop that lowers the limit halfway is judged by the lower one only from there on.
    db.execute("update minute set gpu_limit_w=iif(ts<?,1500,350)", [t + 900]).unwrap();
    assert_eq!(idle(), 15);
}

#[test]
fn a_missing_sensor_is_null_not_zero() {
    let f = fixture(true);
    let db = writer(&f);
    measure(&db, start(&f, DAY), 10, 60);
    let d = day(&f.app.real, DAY).unwrap().unwrap();
    let idle = d.idle.as_ref().unwrap();
    assert_eq!((idle.cpu, idle.gpu, idle.outdoor), (Some(60.0), None, None));
    assert_eq!((d.metrics.gpu.clone(), d.minutes_above.gpu80), (None, 0));
    assert_eq!(d.metrics.cpu, Some(Metric { mean: 60.0, p95: 60.0, max: 62.0 }));
    assert!(compare(&d, &d).iter().all(|i| i.sensor != "gpu" && i.change.adjusted.is_none()));
}

#[test]
fn repeated_kernel_errors_are_one_line_with_first_and_last_time() {
    let f = fixture(true);
    let (db, t) = (writer(&f), start(&f, DAY) + 36000);
    measure(&db, t, 10, 60);
    let logged = |ts: i64, text: &str| {
        db.execute("insert into event values(?,'kernel',?)", rusqlite::params![ts, text]).unwrap();
    };
    // Noise that an earlier version recorded, before everything else and in number.
    for i in 0..500 {
        logged(t - 3000 + i * 5, "pcieport 0000:00:01.1: AER: Corrected error message received from 0000:01:00.0");
    }
    logged(t, "nvme nvme0: I/O 5 QID 3 timeout, aborting");
    logged(t + 60, "NVRM: Xid (PCI:0000:01:00): 79, pid=1, GPU has fallen off the bus.");
    logged(t + 90, "nvme nvme0: I/O 77 QID 1 timeout, aborting");
    logged(t + 600, "nvme nvme0: I/O 9 QID 1 timeout, aborting");
    logged(t + 86400, "Oops: another day");
    let errors = day(&f.app.real, DAY).unwrap().unwrap().kernel_errors;
    let brief: Vec<_> =
        errors.iter().map(|e| (e.count, e.varies, e.corrected, &e.first[11..], &e.last[11..])).collect();
    assert_eq!(
        brief,
        [
            (3, true, false, "10:00:00", "10:10:00"),
            (1, false, false, "10:01:00", "10:01:00"),
            (500, false, true, "09:10:00", "09:51:35"),
        ]
    );
    assert_eq!(errors[0].text, "nvme nvme0: I/O 5 QID 3 timeout, aborting");
    let spans: Vec<_> = errors[0].intervals.iter().map(|i| (&i.start[11..], &i.end[11..])).collect();
    assert_eq!(spans, [("10:00:00", "10:01:30"), ("10:10:00", "10:10:00")]);
    assert!(errors[2].intervals.is_empty());
}

#[test]
fn a_peak_is_judged_by_the_gpu_limit_of_its_own_minute() {
    let f = fixture(true);
    let db = writer(&f);
    let t = start(&f, DAY);
    let gpu = |ts: i64, w: i64, limit: Option<i64>| {
        db.execute(
            "insert into minute(ts,boot,gpu_w,max_gpu_w,gpu_limit_w) values(?1,1,?2,?2,?3)",
            (ts, w * 10, limit),
        )
        .unwrap();
    };
    gpu(t, 90, Some(950));
    gpu(t + 60, 35, Some(350));
    let power = |date: &str| day(&f.app.real, date).unwrap().unwrap().gpu_power;
    let peak = |over| Some(GpuPower { w: 90.0, limit: Some(95.0), over });
    // Another boot, on battery, came later. It says nothing about this peak.
    db.execute("insert into gpu_limit values(1,95),(2,35)", []).unwrap();
    assert_eq!(power(DAY), peak(None));
    gpu(t + 120, 50, Some(350));
    assert_eq!(power(DAY), peak(Some(crate::judge::Over { w: 50.0, limit: 35.0, count: 1 })));
    let next = start(&f, "2026-03-11");
    gpu(next, 300, None);
    assert_eq!(power("2026-03-11"), Some(GpuPower { w: 300.0, limit: None, over: None }));
}

#[test]
fn games_are_compared_by_the_minutes_in_focus() {
    let f = fixture(true);
    let db = writer(&f);
    for (date, cpu, in_focus) in [(DAY, 70, 600), ("2026-03-11", 60, 600), ("2026-03-12", 60, 0)] {
        let t = start(&f, date);
        measure(&db, t, 10, cpu);
        measure(&db, t + 600, 10, 40);
        opened(&db, t, t + 1200, "some_game");
        if in_focus > 0 {
            focus(&db, t, t + in_focus, "some_game");
        }
    }
    let of = |date| day(&f.app.real, date).unwrap().unwrap();
    let items = compare(&of(DAY), &of("2026-03-11"));
    assert_eq!((items[0].name.as_str(), items[0].change.raw, items[0].minutes), ("some_game", -10.0, (10, 10)));
    assert!(compare(&of(DAY), &of("2026-03-12")).is_empty());
}

/// Ten idle minutes for each `(CPU, power source)`.
fn powered_day(f: &Fixture, db: &Connection, date: &str, blocks: &[(i64, Option<i64>)]) -> Day {
    let t = start(f, date);
    for (i, (cpu, source)) in (0..).zip(blocks) {
        measure(db, t + i * 600, 10, *cpu);
        db.execute("update minute set power_source=? where ts>=? and ts<?", (source, t + i * 600, t + (i + 1) * 600))
            .unwrap();
    }
    focus(db, t, t + 600 * blocks.len() as i64, "editor");
    day(&f.app.real, date).unwrap().unwrap()
}

/// Kind, difference, minutes and power source.
type Compared = (&'static str, f64, (usize, usize), Option<Power>);

fn cpu_of(items: &[Item]) -> Vec<Compared> {
    items.iter().filter(|i| i.sensor == "cpu").map(|i| (i.kind, i.change.raw, i.minutes, i.power)).collect()
}

#[test]
fn a_desktop_keeps_its_comparisons_across_the_old_and_the_new_history() {
    let f = fixture(true);
    let db = writer(&f);
    let old = powered_day(&f, &db, DAY, &[(60, None)]);
    let older = powered_day(&f, &db, "2026-03-09", &[(60, None)]);
    // The day of the upgrade has both.
    let both = powered_day(&f, &db, "2026-03-11", &[(50, None), (50, Some(0))]);
    let new = powered_day(&f, &db, "2026-03-12", &[(40, Some(0))]);
    for (a, b, raw, minutes) in
        [(&older, &old, 0.0, (10, 10)), (&old, &both, -10.0, (10, 20)), (&both, &new, -10.0, (20, 10))]
    {
        assert_eq!(cpu_of(&compare(a, b)), [("idle", raw, minutes, None), ("app", raw, minutes, None)]);
    }
    let json = serde_json::to_value(&both).unwrap();
    assert_eq!((&json["power"], &json["idle"]["comparable"]), (&serde_json::Value::Null, &serde_json::json!([null])));
}

#[test]
fn battery_and_ac_are_never_compared_with_each_other_nor_with_the_unknown() {
    let f = fixture(true);
    let db = writer(&f);
    let of = |date: &str, blocks: &[(i64, Option<i64>)]| powered_day(&f, &db, date, blocks);
    let (ac, battery) = (of("2026-03-01", &[(60, Some(1))]), of("2026-03-02", &[(45, Some(2))]));
    let (unknown, older) = (of("2026-03-03", &[(60, None)]), of("2026-03-04", &[(50, None)]));
    let changed = of("2026-03-05", &[(60, Some(3))]);
    for (a, b) in [(&ac, &battery), (&unknown, &ac), (&unknown, &battery), (&unknown, &older), (&changed, &changed)] {
        assert_eq!(compare(a, b), [], "{} and {}", a.date, b.date);
    }
    // A day with both sources is compared with each one by its own minutes, not by the average of all of them.
    let mixed = of("2026-03-06", &[(62, Some(1)), (41, Some(2)), (41, Some(2))]);
    assert_eq!(cpu_of(&compare(&ac, &mixed))[0], ("idle", 2.0, (10, 10), Some(Power::Ac)));
    assert_eq!(cpu_of(&compare(&battery, &mixed))[1], ("app", -4.0, (10, 20), Some(Power::Battery)));
    // With both on both days, the one with more to compare.
    let next = of("2026-03-07", &[(70, Some(1)), (40, Some(2)), (40, Some(2))]);
    assert_eq!(cpu_of(&compare(&mixed, &next))[0], ("idle", -1.0, (20, 20), Some(Power::Battery)));
    assert_eq!(mixed.power, Some(Powered { ac: 10, battery: 20, ..Powered::default() }));
    assert_eq!(unknown.power, Some(Powered { unknown: 10, ..Powered::default() }));
}

#[test]
fn the_first_battery_ever_seen_reaches_the_days_in_memory() {
    let f = fixture(false);
    let db = writer(&f);
    powered_day(&f, &db, DAY, &[(60, None)]);
    measure(&db, start(&f, "2026-03-12"), 10, 50);
    let first = || serde_json::from_str::<serde_json::Value>(&list(&f.app.real).unwrap()).unwrap()[0]["power"].take();
    assert_eq!(first(), serde_json::Value::Null);
    db.execute("insert into minute(ts,power_source) values(?,2)", [start(&f, "2026-03-12") + 6000]).unwrap();
    assert_eq!(first()["unknown"], 10);
}

#[test]
fn days_follow_the_configured_timezone() {
    let f = fixture(true);
    let db = writer(&f);
    measure(&db, start(&f, DAY) - 60, 2, 50);
    assert_eq!(dates(&f.app.real, &db).unwrap(), ["2026-03-09", DAY]);
    for bad in ["2026-03-08", "20260310", "2026-3-10", "x' or 1=1", ""] {
        assert!(day(&f.app.real, bad).unwrap().is_none(), "{bad}");
    }
}

#[test]
fn closed_days_stay_in_memory_until_the_past_changes() {
    let f = fixture(false);
    let db = writer(&f);
    let t = start(&f, DAY);
    measure(&db, t, 10, 60);
    opened(&db, t, t + 300, "steam_app_1");
    let kept = || f.app.real.closed.as_ref().unwrap().lock().unwrap().days.len();
    let parse = || serde_json::from_str::<serde_json::Value>(&list(&f.app.real).unwrap()).unwrap();

    // The only day is still open.
    parse();
    assert_eq!(kept(), 0);
    measure(&db, start(&f, "2026-03-12"), 10, 50);
    let first = parse();
    assert_eq!((kept(), first.as_array().unwrap().len()), (1, 2));
    // Served from memory: a change that never happens in practice is not seen.
    db.execute("update minute set cpu_c=990", []).unwrap();
    assert_eq!(parse()[0], first[0]);
    // A boot found to have ended abruptly, and the name of a game learned later, are.
    db.execute("insert into boot values(1,'a',?,?,'abrupt')", [t, t + 60]).unwrap();
    assert_eq!(parse()[0]["outages"].as_array().unwrap().len(), 1);
    assert_eq!(parse()[0]["usages"][0]["app"], "steam_app_1");
    db.execute("insert into app values('steam_app_1','Some Game')", []).unwrap();
    assert_eq!(parse()[0]["usages"][0]["app"], "Some Game");
    // So is a kernel error that was read late.
    assert_eq!(parse()[0]["kernelErrors"].as_array().unwrap().len(), 0);
    db.execute("insert into event values(?,'kernel','Oops: 0002')", [t]).unwrap();
    assert_eq!(parse()[0]["kernelErrors"][0]["count"], 1);
}

#[test]
fn a_day_without_final_weather_is_not_kept() {
    let f = fixture(true);
    let db = writer(&f);
    // The place is configured, but its weather cannot be fetched in tests.
    measure(&db, start(&f, DAY), 10, 60);
    measure(&db, start(&f, "2026-03-12"), 10, 60);
    list(&f.app.real).unwrap();
    assert!(f.app.real.closed.as_ref().unwrap().lock().unwrap().days.is_empty());
}

#[test]
fn memory_is_bounded_and_drops_the_oldest() {
    let mut closed = Closed::default();
    let big: Arc<str> = "x".repeat(Closed::MAX_BYTES / 4).into();
    for i in 1..=9 {
        closed.insert("s", &format!("2026-01-0{i}"), big.clone());
    }
    assert!(closed.bytes <= Closed::MAX_BYTES);
    assert!(closed.get("s", "2026-01-01").is_none());
    assert!(closed.get("s", "2026-01-09").is_some());
    assert!(closed.get("other", "2026-01-09").is_none());
}
