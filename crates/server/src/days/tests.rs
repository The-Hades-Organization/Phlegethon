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
        db.execute("insert or replace into gpu_limit values(1,?)", [limit]).unwrap();
        assert_eq!(idle(), expected, "{limit} W");
    }
    // The limit of another boot does not count.
    db.execute("update gpu_limit set boot=2, w=35", []).unwrap();
    assert_eq!(idle(), 20);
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
    // So is the limit of a small card, which decides what is idle. A larger one changes nothing and evicts nothing.
    let stamp = || stamp(&f.app.real, &db).unwrap();
    let before = stamp();
    db.execute("insert into gpu_limit values(1,150)", []).unwrap();
    assert_eq!(stamp(), before);
    db.execute("update gpu_limit set w=35", []).unwrap();
    assert_ne!(stamp(), before);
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
