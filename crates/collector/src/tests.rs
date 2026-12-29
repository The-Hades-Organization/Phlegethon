use super::*;
use phlegethon_core::power::PowerSource;
use phlegethon_sensors::Gpu;
use rusqlite::{Connection, types::FromSql};
use std::{fs, path::PathBuf};
use tempfile::TempDir;

/// On a minute boundary.
const T0: i64 = 1_800_000_000;

struct Fake {
    dir: TempDir,
}

impl Fake {
    fn new() -> Self {
        let fake = Self { dir: tempfile::tempdir().unwrap() };
        fake.put("proc/sys/kernel/random/boot_id", "boot-a\n");
        fake.put("proc/uptime", "1000.50 9.9\n");
        fake
    }
    fn path(&self, file: &str) -> PathBuf {
        self.dir.path().join(file)
    }
    fn put(&self, file: &str, text: &str) {
        let file = self.path(file);
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(file, text).unwrap();
    }
    fn collector(&self) -> Collector {
        let host = Host { proc: self.path("proc"), steam: vec![self.path("steam"), self.path("linked")] };
        Collector::open(&self.path("history.db"), host, 1000).unwrap()
    }
    fn db(&self) -> Connection {
        Connection::open(self.path("history.db")).unwrap()
    }
    fn get<T: FromSql>(&self, sql: &str) -> T {
        self.db().query_row(sql, [], |r| r.get(0)).unwrap()
    }
    fn process(&self, pid: u32, cmdline: &str, start_ticks: u64) {
        self.put(&format!("proc/{pid}/cmdline"), cmdline);
        let before = "0 ".repeat(18);
        self.put(&format!("proc/{pid}/stat"), &format!("{pid} (a) name) S {before}{start_ticks} 0 0\n"));
    }
}

fn idle() -> Reading {
    Reading { cpu_c: Some(50.0), cpu_use: Some(3.0), ..Default::default() }
}

fn busy() -> Reading {
    Reading { gpu: Some(Gpu { temp_c: 70, power_w: Some(120.0), ..Default::default() }), ..idle() }
}

fn seconds(s: u64) -> Duration {
    Duration::from_secs(s)
}

#[test]
fn a_sample_lands_in_the_right_columns_and_a_missing_sensor_stays_null() {
    let fake = Fake::new();
    let mut c = fake.collector();
    let gpu = Gpu {
        temp_c: 51,
        use_pct: Some(2),
        power_w: Some(28.123),
        clock_mhz: Some(3),
        mem_mb: Some(4),
        fan_pct: None,
        reasons: Some(0x80),
        power_limit_w: Some(142.5),
    };
    let r = Reading {
        cpu_c: Some(59.7),
        cpu_use: Some(12.5),
        cpu_mhz: Some(4200),
        apu_w: Some(30.1),
        gpu: Some(gpu),
        ssd_c: Some(47.9),
        ssd_read_kbs: Some(5),
        ssd_written_kbs: Some(6),
        ram_mb: Some(7),
        swap_mb: Some(8),
        power_source: Some(PowerSource::Battery),
    };
    c.tick(&r, T0, Instant::now()).unwrap();
    c.store.push(Sample::new(T0 + 5, &Reading::default()));
    c.store.flush(T0 + 5, &mut c.tracker).unwrap();
    let row = |ts: i64| -> Vec<Option<f64>> {
        fake.db().query_row("select * from v_sample where ts=?", [ts], |r| (2..20).map(|i| r.get(i)).collect()).unwrap()
    };
    let expected =
        [59.7, 12.5, 4200.0, 30.1, 51.0, 2.0, 28.1, 3.0, 4.0, f64::NAN, 128.0, 47.9, 5.0, 6.0, 7.0, 8.0, 142.5, 2.0]
            .map(Some);
    for (i, (got, want)) in row(T0).into_iter().zip(expected).enumerate() {
        assert_eq!(got, want.filter(|w| !w.is_nan()), "column {i}");
    }
    assert_eq!(row(T0 + 5), [None; 18]);
}

#[test]
fn each_minute_keeps_the_gpu_limit_that_was_in_force_at_its_peak() {
    let fake = Fake::new();
    let mut c = fake.collector();
    let mut push = |s: i64, power_w: f64, power_limit_w: Option<f64>| {
        let gpu = Gpu { power_w: Some(power_w), power_limit_w, ..Default::default() };
        c.store.push(Sample::new(T0 + s, &Reading { gpu: Some(gpu), ..idle() }));
    };
    // Unplugged in the middle of the first minute: 90 W was within the 95 W of that moment.
    push(0, 90.0, Some(95.0));
    push(30, 34.0, Some(35.0));
    push(60, 34.0, Some(35.0));
    push(90, 30.0, Some(95.0));
    // The reading of the peak has no limit, so the one of its neighbour does not count.
    push(120, 60.0, None);
    push(150, 20.0, Some(35.0));
    c.store.flush(T0 + 180, &mut c.tracker).unwrap();
    c.store.summarize(T0 + 180, 1000).unwrap();
    let limits: Vec<(f64, Option<f64>)> = fake
        .db()
        .prepare("select max_gpu_w,gpu_limit_w from v_minute order by ts")
        .unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    assert_eq!(limits, [(90.0, Some(95.0)), (34.0, Some(35.0)), (60.0, None)]);
}

#[test]
fn a_minute_has_a_power_source_only_if_all_of_it_does() {
    use PowerSource::{Ac, Battery, NotApplicable};
    let fake = Fake::new();
    let mut c = fake.collector();
    let minutes = [
        ([Some(Ac), Some(Ac)], Some(1)),
        ([Some(Ac), Some(Battery)], Some(PowerSource::CHANGED)),
        ([Some(Battery), Some(Battery)], Some(2)),
        ([Some(Battery), None], None),
        ([None, None], None),
        ([Some(NotApplicable), Some(NotApplicable)], Some(0)),
    ];
    for (i, (sources, _)) in (0..).zip(&minutes) {
        for (s, power_source) in (0..).zip(sources) {
            let reading = Reading { power_source: *power_source, ..idle() };
            c.store.push(Sample::new(T0 + i * 60 + s * 30, &reading));
        }
    }
    c.store.flush(T0 + 600, &mut c.tracker).unwrap();
    c.store.summarize(T0 + 600, 1000).unwrap();
    for (i, (sources, code)) in (0..).zip(minutes) {
        let sql = format!("select power_source from v_minute where ts={}", T0 + i * 60);
        assert_eq!(fake.get::<Option<i64>>(&sql), code, "{sources:?}");
    }
}

#[test]
fn idle_samples_wait_for_the_commit_and_loaded_ones_do_not() {
    let fake = Fake::new();
    let (mut c, start) = (fake.collector(), Instant::now());
    let mut written = |s: u64, r: Reading| {
        c.tick(&r, T0 + s as i64, start + seconds(s)).unwrap();
        fake.get::<i64>("select count(*) from sample")
    };
    assert_eq!([0, 5, 10, 15].map(|s| written(s, idle())), [1, 1, 1, 4]);
    assert_eq!([20, 22, 24].map(|s| written(s, busy())), [5, 6, 7]);
    assert_eq!(written(26, Reading { cpu_use: Some(50.1), ..idle() }), 8);
    assert_eq!(written(28, idle()), 8);
}

#[test]
fn gpu_load_is_relative_to_the_limit_of_a_small_card() {
    let loaded = |power_w, power_limit_w| {
        is_loaded(&Reading { gpu: Some(Gpu { power_w: Some(power_w), power_limit_w, ..Default::default() }), ..idle() })
    };
    assert!(loaded(30.0, Some(35.0)));
    assert!(!loaded(10.0, Some(35.0)));
    // From 90 W up, without a limit, or with one that makes no sense, the threshold is 45 W.
    for limit in [Some(90.0), Some(150.0), Some(450.0), Some(0.0), None] {
        assert_eq!([45.0, 45.1].map(|w| loaded(w, limit)), [false, true], "{limit:?}");
    }
}

#[test]
fn only_finished_minutes_are_summarized() {
    let fake = Fake::new();
    let mut c = fake.collector();
    for (s, cpu) in [(0, 40.0), (20, 41.0), (40, 60.0), (60, 90.0)] {
        c.store.push(Sample::new(T0 + s, &Reading { cpu_c: Some(cpu), ..Default::default() }));
    }
    c.store.flush(T0 + 60, &mut c.tracker).unwrap();
    c.store.summarize(T0 + 119, 1000).unwrap();
    let row = |ts: i64| {
        fake.db()
            .query_row("select n,cpu_c,max_cpu_c,gpu_c from v_minute where ts=?", [ts], |r| {
                Ok((r.get::<_, i64>(0)?, r.get::<_, f64>(1)?, r.get::<_, f64>(2)?, r.get::<_, Option<f64>>(3)?))
            })
            .ok()
    };
    assert_eq!((row(T0), row(T0 + 60)), (Some((3, 47.0, 60.0, None)), None));
    c.store.summarize(T0 + 120, 1000).unwrap();
    assert_eq!(row(T0 + 60), Some((1, 90.0, 90.0, None)));
}

#[test]
fn the_first_minute_is_summarized_when_it_ends_and_the_next_ones_every_five() {
    let fake = Fake::new();
    let (mut c, start) = (fake.collector(), Instant::now());
    // Starts 32 s into a minute; the last samples of that minute are still in the queue when it ends.
    let mut minutes = |from: u64, to: u64| {
        for s in (from..to).step_by(5) {
            c.tick(&idle(), T0 + 32 + s as i64, start + seconds(s)).unwrap();
        }
        (
            fake.get::<i64>("select count(*) from minute"),
            fake.get::<Option<i64>>("select max(n) from minute where ts=1800000000"),
        )
    };
    assert_eq!(minutes(0, 30), (0, None));
    assert_eq!(minutes(30, 35), (1, Some(6)));
    assert_eq!(minutes(35, 330), (1, Some(6)), "back to one round every 5 min");
    assert_eq!(minutes(330, 335).0, 6);
}

#[test]
fn the_cap_drops_old_samples_but_never_the_last_day_nor_a_summary() {
    let fake = Fake::new();
    let mut c = fake.collector();
    let fill = |from: i64, to: i64| {
        fake.db()
            .execute(
                "with recursive t(ts) as (select ?1 union all select ts+5 from t where ts+5<?2)
                 insert into sample select ts,1,500,30,4000,300,50,10,300,900,900,40,1,450,90,90,8000,0,1700,null from t",
                [from, to],
            )
            .unwrap();
    };
    let day = 86400;
    fill(T0 - 3 * day, T0);
    c.store.summarize(T0, 1000).unwrap();
    let all: i64 = fake.get("select count(*) from sample");
    assert_eq!(all, 3 * day / 5, "below the cap nothing goes away");
    // One day alone is already above 0 MB, so this deletes as much as it is allowed to.
    c.store.summarize(T0, 0).unwrap();
    assert_eq!(fake.get::<i64>("select min(ts) from sample"), T0 - day);
    assert_eq!(fake.get::<i64>("select count(*) from minute"), 3 * day / 60);
}

#[test]
fn a_boot_without_an_end_becomes_abrupt_and_a_clean_one_stays_clean() {
    let fake = Fake::new();
    drop(fake.collector()); // the power goes out
    fake.put("proc/sys/kernel/random/boot_id", "boot-b\n");
    let mut c = fake.collector();
    let end = |id: &str| fake.get::<Option<String>>(&format!("select ending from boot where id='{id}'"));
    assert_eq!((end("boot-a").as_deref(), end("boot-b")), (Some("abrupt"), None));
    c.store.push(Sample::new(T0, &idle()));
    c.store.close(T0, &mut c.tracker).unwrap();
    drop(c);
    assert_eq!(fake.get::<i64>("select boot from sample"), 2);
    // A restart in the same boot reopens it instead of creating another one.
    let mut c = fake.collector();
    assert_eq!(end("boot-b"), None);
    c.store.close(T0, &mut c.tracker).unwrap();
    fake.put("proc/sys/kernel/random/boot_id", "boot-c\n");
    fake.collector();
    assert_eq!((end("boot-b").as_deref(), fake.get::<i64>("select count(*) from boot")), (Some("clean"), 3));
}

#[test]
fn stopping_writes_what_is_pending() {
    struct Fixed(u32);
    impl Source for Fixed {
        fn read(&mut self) -> Reading {
            self.0 += 1;
            idle()
        }
    }
    let fake = Fake::new();
    let mut c = fake.collector();
    c.store.push(Sample::new(T0, &idle()));
    let (stop, mut source) = (Stop::new().unwrap(), Fixed(0));
    std::thread::scope(|s| {
        s.spawn(|| {
            std::thread::sleep(Duration::from_millis(1200));
            stop.trigger();
        });
        c.collect(&mut source, &stop).unwrap();
    });
    assert_eq!(source.0, 2, "the reference reading and one sample");
    assert_eq!(fake.get::<i64>("select count(*) from sample"), 2);
    assert_eq!(fake.get::<String>("select ending from boot"), "clean");
}

#[test]
fn a_database_failure_keeps_up_to_an_hour_of_samples() {
    let fake = Fake::new();
    let (mut c, start) = (fake.collector(), Instant::now());
    fake.db().execute("alter table sample rename to away", []).unwrap();
    for i in 0..800 {
        let result = c.tick(&idle(), T0 + i * 5, start + seconds(i as u64 * 5));
        assert!(result.is_err(), "sample {i}");
    }
    fake.db().execute("alter table away rename to sample", []).unwrap();
    c.tick(&idle(), T0 + 4000, start + seconds(4000)).unwrap();
    assert_eq!(fake.get::<i64>("select count(*) from sample"), 720);
    assert_eq!(fake.get::<i64>("select max(ts) from sample"), T0 + 4000);
}

#[test]
fn a_steam_game_is_one_session_with_a_name() {
    let fake = Fake::new();
    let reaper = "/steam/reaper\0SteamLaunch\0AppId=42\0--\0game\0";
    fake.process(10, reaper, 50_000);
    fake.process(11, reaper, 60_000); // a second process of the same game
    fake.process(12, "grep\0reaper SteamLaunch AppId=77\0", 1);
    fake.process(13, "/steam/reaper\0SteamLaunch\0AppId=\0", 1);
    fake.put(
        "steam/steamapps/appmanifest_42.acf",
        "\"AppState\"\n{\n\t\"appid\"\t\t\"42\"\n\t\"name\"\t\t\"Some Game\"\n}\n",
    );
    fake.put("steam/steamapps/appmanifest_43.acf", "\"AppState\" {");
    let (mut c, start) = (fake.collector(), Instant::now());
    c.tick(&idle(), T0, start).unwrap();
    fake.put("proc/uptime", "1030.90 9.9\n"); // rounding moves the computed start by a second
    c.tick(&idle(), T0 + 32, start + seconds(32)).unwrap();
    let rows: Vec<(String, i64, i64)> = fake
        .db()
        .prepare("select name, started, ended from open_app join app on class=app")
        .unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    assert_eq!(rows, [("Some Game".into(), T0 - 501, T0 + 32)]);
    // Closed and opened again: another session.
    fs::remove_dir_all(fake.path("proc/10")).unwrap();
    c.tick(&idle(), T0 + 64, start + seconds(64)).unwrap();
    assert_eq!(fake.get::<i64>("select count(*) from open_app"), 2);
}

fn manifest(id: u32, name: &str) -> String {
    format!("\"AppState\"\n{{\n\t\"appid\"\t\t\"{id}\"\n\t\"name\"\t\t\"{name}\"\n}}\n")
}

/// `libraryfolders.vdf` as Steam writes it, with the numbers of the games of each library.
fn library_list(folders: &[PathBuf]) -> String {
    let entry = |(i, folder): (usize, &PathBuf)| {
        format!(
            "\t\"{i}\"\n\t{{\n\t\t\"path\"\t\t\"{}\"\n\t\t\"apps\"\n\t\t{{\n\t\t\t\"42\"\t\t\"1\"\n\t\t}}\n\t}}\n",
            folder.display()
        )
    };
    format!("\"libraryfolders\"\n{{\n{}}}\n", folders.iter().enumerate().map(entry).collect::<String>())
}

#[test]
fn a_game_in_any_library_folder_has_a_name() {
    let fake = Fake::new();
    // The root lists itself, a library on another disk and one on a disk that is not mounted.
    let folders = ["steam", "disk", "unmounted"].map(|f| fake.path(f));
    fake.put("steam/steamapps/libraryfolders.vdf", &library_list(&folders));
    fake.put("steam/steamapps/appmanifest_42.acf", &manifest(42, "Some Game"));
    fake.put("disk/steamapps/appmanifest_43.acf", &manifest(43, "Other Disk"));
    let (mut c, start) = (fake.collector(), Instant::now());
    c.tick(&idle(), T0, start).unwrap();
    let names = || fake.get::<String>("select group_concat(class||'='||name, ';' order by class) from app");
    assert_eq!(names(), "steam_app_42=Some Game;steam_app_43=Other Disk");
    // The disk is mounted later.
    fake.put("unmounted/steamapps/appmanifest_44.acf", &manifest(44, "Late Disk"));
    c.tick(&idle(), T0 + 600, start + seconds(600)).unwrap();
    assert_eq!(names(), "steam_app_42=Some Game;steam_app_43=Other Disk;steam_app_44=Late Disk");
}

#[test]
fn a_manifest_is_read_once_until_it_changes_even_through_a_link() {
    let fake = Fake::new();
    fake.put("steam/steamapps/libraryfolders.vdf", &library_list(&[fake.path("linked")]));
    fake.put("steam/steamapps/appmanifest_42.acf", &manifest(42, "Some Game"));
    fake.put("steam/steamapps/appmanifest_43.acf", "\"AppState\" {"); // Steam is still writing it
    std::os::unix::fs::symlink(fake.path("steam"), fake.path("linked")).unwrap();
    let (mut names, roots) = (steam::Names::default(), [fake.path("steam"), fake.path("linked")]);
    let game = |id: u32, name: &str| (format!("steam_app_{id}"), name.to_owned());
    assert_eq!(names.changed(&roots), [game(42, "Some Game")]);
    assert_eq!(names.changed(&roots), []);
    fake.put("steam/steamapps/appmanifest_43.acf", &manifest(43, "New"));
    assert_eq!(names.changed(&roots), [game(43, "New")]);
    let file = fs::File::options().append(true).open(fake.path("steam/steamapps/appmanifest_42.acf")).unwrap();
    file.set_modified(std::time::SystemTime::UNIX_EPOCH).unwrap();
    assert_eq!(names.changed(&roots), [game(42, "Some Game")]);
    names.forget();
    assert_eq!(names.changed(&roots).len(), 2);
}

#[test]
fn focus_sessions_reach_the_table_with_each_commit() {
    let fake = Fake::new();
    let (mut c, start) = (fake.collector(), Instant::now());
    let (sender, focus) = channel();
    c.focus = Some(focus);
    c.tracker = Tracker::new(T0 - 100, T0);
    let rows = || -> Vec<(i64, i64, String, String)> {
        let db = fake.db();
        let mut query =
            db.prepare("select started-1800000000,ended-1800000000,app,category from usage order by 1").unwrap();
        let rows = query.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))).unwrap();
        rows.collect::<Result<_, _>>().unwrap()
    };
    let row = |a, z, app: &str, category: &str| (a, z, app.to_owned(), category.to_owned());
    let mut tick = |s: i64, change: Option<&str>| {
        if let Some(app) = change {
            sender.send(Change { ts: T0 + s, app: (!app.is_empty()).then(|| app.into()) }).unwrap();
        }
        c.tick(&idle(), T0 + s, start + seconds(s as u64)).unwrap();
    };
    tick(0, Some("kitty"));
    tick(15, None);
    assert_eq!(rows(), [row(0, 15, "kitty", "dev")]);
    tick(20, Some("steam_app_42"));
    tick(30, None);
    assert_eq!(rows(), [row(0, 20, "kitty", "dev"), row(20, 30, "steam_app_42", "game")]);
    tick(35, Some(""));
    c.follow_focus(T0 + 40);
    c.store.close(T0 + 40, &mut c.tracker).unwrap();
    assert_eq!(rows()[1], row(20, 35, "steam_app_42", "game"));
    assert_eq!(c.store.last_focus().unwrap(), T0 + 35);
}
