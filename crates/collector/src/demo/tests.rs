use super::*;
use phlegethon_core::testlog::ABORTED;
use std::{collections::BTreeMap, path::PathBuf};

fn files(root: &Path) -> BTreeMap<PathBuf, Vec<u8>> {
    let mut all = BTreeMap::new();
    let mut dirs = vec![root.to_path_buf()];
    while let Some(dir) = dirs.pop() {
        for path in fs::read_dir(dir).unwrap().map(|e| e.unwrap().path()) {
            if path.is_dir() {
                dirs.push(path);
            } else {
                all.insert(path.strip_prefix(root).unwrap().into(), fs::read(&path).unwrap());
            }
        }
    }
    all
}

#[test]
fn the_same_week_every_time_and_only_inside_demo() {
    let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    fs::write(a.path().join("history.db"), "real data").unwrap();
    let tz = TimeZone::get("America/Sao_Paulo").unwrap();
    let (first, second) = (DataDir::new(a.path()).demo(), DataDir::new(b.path()).demo());
    generate_in(&first, &tz).unwrap();
    fs::write(first.logs().join("log-20200101-000000.csv"), "leftover").unwrap();
    generate_in(&first, &tz).unwrap();
    generate_in(&second, &tz).unwrap();
    let week = files(first.root());
    assert!(week == files(second.root()));
    assert_eq!(week.len(), 1 + 1 + 4 + 7, "{:?}", week.keys());
    let outside: Vec<_> = files(a.path()).into_keys().filter(|p| !p.starts_with("demo")).collect();
    assert_eq!(outside, [PathBuf::from("history.db")]);
    assert_eq!(fs::read(a.path().join("history.db")).unwrap(), b"real data");
}

#[test]
fn the_week_is_plausible_and_says_it_is_simulated() {
    let dir = tempfile::tempdir().unwrap();
    let demo = DataDir::new(dir.path()).demo();
    generate_in(&demo, &TimeZone::UTC).unwrap();

    let w: serde_json::Value =
        serde_json::from_slice(&fs::read(demo.weather().join("2026-12-25.json")).unwrap()).unwrap();
    assert_eq!(w["source"], "simulated");
    for key in ["time", "temperature_2m", "relative_humidity_2m", "apparent_temperature"] {
        assert_eq!(w["hourly"][key].as_array().unwrap().len(), 24, "{key}");
    }
    assert_eq!(w["hourly"]["temperature_2m"][15], 31.2);

    for (id, seconds) in [("20261222-113007", 561), ("20261223-115007", 1430), ("20261227-131507", 1430)] {
        let log = fs::read_to_string(demo.logs().join(testlog_name(id))).unwrap();
        let samples: Vec<Vec<&str>> =
            log.lines().filter(|l| l.starts_with("2026")).map(|l| l.split(',').collect()).collect();
        assert_eq!(samples.len(), seconds, "{id}");
        assert_eq!(log.lines().last().unwrap().starts_with("# DONE | simulado"), seconds == 1430);
        assert!(!log.contains(ABORTED));
        for s in samples {
            // A test that crossed a cut-off would have been aborted.
            let [cpu, ssd, gpu] = [2, 3, 4].map(|i: usize| s[i].parse::<i32>().unwrap());
            assert!((30..90).contains(&cpu) && (30..80).contains(&ssd) && (30..90).contains(&gpu), "{id}: {s:?}");
        }
    }

    let db = db::open_reader(&demo.database()).unwrap();
    let get = |sql: &str| db.query_row(sql, [], |r| r.get::<_, i64>(0)).unwrap();
    assert_eq!(get("select count(*) from sample"), 120);
    assert_eq!(get("select count(*) from v_minute where gpu_limit_w is not 170 or power_source is not 0"), 0);
    assert_eq!(get("select count(*) from boot where ending='abrupt'"), 2);
    assert_eq!(get("select count(*) from boot where id not like 'simulated-%'"), 0);
    assert!(get("select count(*) from event where kind='kernel'") > 0);
    assert_eq!(get("select count(*) from event where detail not like '%simulated%'"), 0);
    assert_eq!(get("select count(*) from minute where boot not in (select n from boot)"), 0);
    assert_eq!(
        get("select count(*) from v_minute where cpu_c not between 20 and 95 or gpu_c not between 20 and 90"),
        0
    );
    assert_eq!(get("select count(distinct date(ts,'unixepoch')) from minute"), 7);
}

fn testlog_name(id: &str) -> String {
    phlegethon_core::testlog::file_name(id)
}
