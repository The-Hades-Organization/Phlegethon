use super::*;
use anyhow::bail;
use std::collections::BTreeMap;

/// The schema as the earlier versions created it, word by word.
const SCHEMA: &str = "
pragma auto_vacuum=incremental;
pragma journal_mode=wal;
CREATE TABLE amostra(ts integer primary key, boot integer, cpu_c,cpu_uso,cpu_mhz,apu_w,gpu_c,gpu_uso,gpu_w,gpu_mhz,gpu_mem_mb,gpu_fan,gpu_motivos,ssd_c,ssd_lido_kbs,ssd_escrito_kbs,ram_mb,swap_mb);
CREATE TABLE minuto(ts integer primary key, boot integer, n integer, cpu_c,cpu_uso,cpu_mhz,apu_w,gpu_c,gpu_uso,gpu_w,gpu_mhz,gpu_mem_mb,gpu_fan,gpu_motivos,ssd_c,ssd_lido_kbs,ssd_escrito_kbs,ram_mb,swap_mb,max_cpu_c,max_cpu_uso,max_apu_w,max_gpu_c,max_gpu_uso,max_gpu_w,max_ssd_c,max_ram_mb);
CREATE VIEW v_amostra as select ts, boot, cpu_c/10.0 as cpu_c,cpu_uso/10.0 as cpu_uso,ssd_lido_kbs from amostra;
CREATE VIEW v_minuto as select ts, boot, n, cpu_c/10.0 as cpu_c,max_cpu_uso/10.0 as max_cpu_uso from minuto;
CREATE TABLE boot(n integer primary key, id text unique, inicio integer, ultimo integer, fim text);
CREATE TABLE evento(ts integer, tipo text, detalhe text, unique(ts,tipo,detalhe));
CREATE TABLE uso(inicio integer, fim integer, app text, categoria text, primary key(inicio,app));
CREATE TABLE app(classe text primary key, nome text);";
/// Tables that the first versions did not have.
const LATER: &str = "
CREATE TABLE aberto(inicio integer, fim integer, app text, primary key(inicio,app));
CREATE TABLE limite_gpu(boot integer primary key, w real);
insert into aberto values(1200,1900,'steam_app_1');
insert into limite_gpu values(1,170),(2,142.5);";
const ROWS: &str = "
with recursive t(ts) as (select 60 union all select ts+5 from t where ts<1995)
    insert into amostra select ts,1+(ts>1000),400+ts%300,ts%1000,4000,300,nullif(50+ts%30,55),7,300,900,900,40,4,450,ts,ts+1,8000,0 from t;
insert into minuto select ts/60*60,max(boot),count(*),avg(cpu_c),avg(cpu_uso),1,2,avg(gpu_c),3,4,5,6,7,8,9,10,11,12,13,max(cpu_c),14,15,16,17,18,19,20 from amostra group by ts/60;
insert into boot values(1,'0a',0,900,'abrupto'),(2,'1b',1100,1800,'limpo'),(3,'2c',1850,1995,null);
insert into evento values(5,'kernel','Oops: jogo'),(6,null,null);
insert into uso values(60,70,'a','jogo'),(70,80,'b','navegador'),(80,90,'c','mídia'),(90,95,'d','comunicação'),
    (95,99,'e','produtividade'),(99,100,'jogo','outro'),(100,110,'g','dev'),(110,120,'h',null),(120,130,'i','launcher');
insert into app values('steam_app_1','jogo'),('b',null);";

const SAMPLES: usize = 388;
const DONE: [&str; 2] = ["history.before-migration.db", "history.db"];

fn history(first_versions: bool) -> (tempfile::TempDir, DataDir) {
    let dir = tempfile::tempdir().unwrap();
    let data = DataDir::new(dir.path());
    let db = Connection::open(database(&data)).unwrap();
    db.execute_batch(SCHEMA).unwrap();
    if !first_versions {
        db.execute_batch(LATER).unwrap();
    }
    db.execute_batch(ROWS).unwrap();
    // As a crash leaves it: rows that are only in the WAL, which closing the database would empty.
    let files = ["historico.db", "historico.db-wal"].map(|name| (name, fs::read(dir.path().join(name)).unwrap()));
    drop(db);
    for (name, content) in files {
        fs::write(dir.path().join(name), content).unwrap();
    }
    (dir, data)
}

/// Every row of a table as text.
fn dump(file: &Path, table: &str) -> Vec<String> {
    let db = open(file).unwrap();
    let mut query = db.prepare(&format!("select * from {table} order by 1,2")).unwrap();
    let width = query.column_count();
    let row = |r: &rusqlite::Row| {
        (0..width).map(|i| Ok(format!("{:?}", r.get::<_, rusqlite::types::Value>(i)?))).collect::<Result<Vec<_>, _>>()
    };
    query.query_map([], row).unwrap().map(|r| r.unwrap().join("|")).collect()
}

fn old_rows(file: &Path) -> Vec<Vec<String>> {
    TABLES.iter().map(|t| dump(file, t.old)).collect()
}

fn new_rows(data: &DataDir) -> Vec<Vec<String>> {
    TABLES.iter().map(|t| dump(&data.database(), t.new)).collect()
}

fn files(data: &DataDir) -> Vec<String> {
    let entries = fs::read_dir(data.root()).unwrap();
    let mut names: Vec<_> = entries.map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
    names.sort();
    names
}

fn shape(db: &Connection) -> BTreeMap<String, Vec<String>> {
    let mut query = db.prepare("select name from sqlite_master where type in ('table','view')").unwrap();
    let tables: Vec<String> = query.query_map([], |r| r.get(0)).unwrap().collect::<Result<_, _>>().unwrap();
    tables.into_iter().map(|t| (t.clone(), columns(db, &t).unwrap())).collect()
}

#[test]
fn every_row_arrives_and_only_the_known_words_change() {
    let (_dir, data) = history(false);
    let before = old_rows(&database(&data));
    assert_eq!(before[0].len(), SAMPLES, "the rows in the WAL count");
    assert!(pending(&data));
    migrate(&data).unwrap();
    assert!(!pending(&data));
    let after = new_rows(&data);
    // By position, everything but these two tables is the same, even where a value looks like an old word.
    for (i, table) in TABLES.iter().enumerate().filter(|(_, t)| !["boot", "usage"].contains(&t.new)) {
        assert_eq!(after[i], before[i], "{}", table.new);
    }
    let db = open(&data.database()).unwrap();
    let text = |sql: &str| -> String { db.query_row(sql, [], |r| r.get(0)).unwrap() };
    assert_eq!(
        text("select group_concat(app||'='||coalesce(category,'-')) from (select * from usage order by started)"),
        "a=game,b=browser,c=media,d=communication,e=productivity,jogo=other,g=dev,h=-,i=launcher"
    );
    assert_eq!(
        text("select group_concat(id||'='||coalesce(ending,'-')) from (select * from boot order by n)"),
        "0a=abrupt,1b=clean,2c=-"
    );
    // The same tables, columns and views as a new history.
    let fresh = Connection::open_in_memory().unwrap();
    db::create(&fresh).unwrap();
    assert_eq!(shape(&db), shape(&fresh));
    drop(db);
    assert_eq!(files(&data), DONE);
    assert_eq!(old_rows(&backup_file(&data)), before, "the backup is the file from before");
}

#[test]
fn a_portuguese_history_goes_through_both_migrations() {
    let (dir, data) = history(false);
    let before = old_rows(&database(&data));
    migrate(&data).unwrap();
    assert!(db::outdated(&open(&data.database()).unwrap()).unwrap());
    let migrated = db::open_writer(&data.database()).unwrap();
    assert!(!db::outdated(&migrated).unwrap());
    let fresh = db::open_writer(&dir.path().join("fresh.db")).unwrap();
    assert_eq!(shape(&migrated), shape(&fresh));
    let limits: String = migrated
        .query_row(
            "select group_concat(boot||'='||w) from (select distinct boot, gpu_limit_w w from v_minute order by boot)",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(limits, "1=170.0,2=142.5");
    // The two new columns come last, so what was there is a prefix.
    let after = dump(&data.database(), "minute");
    assert_eq!(after.len(), before[1].len());
    assert!(after.iter().zip(&before[1]).all(|(new, old)| new.starts_with(old.as_str())));
    // The next start finds nothing to do, and the file from before is the backup.
    drop((migrated, fresh));
    migrate(&data).unwrap();
    assert_eq!(dump(&data.database(), "minute"), after);
    assert_eq!(old_rows(&backup_file(&data)), before);
}

#[test]
fn a_history_of_the_first_versions_gets_the_tables_it_lacks() {
    let (_dir, data) = history(true);
    migrate(&data).unwrap();
    assert_eq!(dump(&data.database(), "sample").len(), SAMPLES);
    assert!(dump(&data.database(), "open_app").is_empty() && dump(&data.database(), "gpu_limit").is_empty());
}

#[test]
fn an_interruption_at_any_step_loses_nothing_and_the_next_start_finishes() {
    let whole = {
        let (_dir, data) = history(false);
        migrate(&data).unwrap();
        new_rows(&data)
    };
    for step in [Step::Copied, Step::Translated, Step::Published, Step::Retired] {
        let (_dir, data) = history(false);
        let before = old_rows(&database(&data));
        let stopped = migrate_database(&data, &mut |s| if s == step { bail!("power cut") } else { Ok(()) });
        assert_eq!(stopped.unwrap_err().to_string(), "power cut");
        // Either the old history is there and whole, or the new one is.
        if matches!(step, Step::Copied | Step::Translated) {
            assert!(pending(&data), "{step:?}");
            assert_eq!(old_rows(&database(&data)), before, "{step:?}");
        } else {
            assert!(!pending(&data), "{step:?}");
            assert_eq!(new_rows(&data), whole, "{step:?}");
        }
        migrate(&data).unwrap();
        assert_eq!(new_rows(&data), whole, "{step:?}");
        assert_eq!(files(&data), DONE, "{step:?}");
        assert_eq!(old_rows(&backup_file(&data)), before, "{step:?}");
    }
}

#[test]
fn leftovers_of_a_crash_are_not_used() {
    let (dir, data) = history(false);
    for name in ["history.db.migrating", "history.db.migrating-journal", "history.db-wal", "history.db-shm"] {
        fs::write(dir.path().join(name), "half written").unwrap();
    }
    migrate(&data).unwrap();
    assert_eq!(dump(&data.database(), "sample").len(), SAMPLES);
    assert_eq!(files(&data), DONE);
}

#[test]
fn a_second_start_changes_nothing() {
    let (_dir, data) = history(false);
    migrate(&data).unwrap();
    open(&data.database()).unwrap().execute("insert into minute(ts,cpu_c) values(6000,1)", []).unwrap();
    let content = || DONE.map(|name| fs::read(data.root().join(name)).unwrap());
    let first = content();
    migrate(&data).unwrap();
    assert!(content() == first);
    assert_eq!(files(&data), DONE);
}

#[test]
fn an_existing_history_is_never_replaced() {
    let (_dir, data) = history(false);
    let before = old_rows(&database(&data));
    drop(db::open_writer(&data.database()).unwrap());
    migrate(&data).unwrap();
    assert!(dump(&data.database(), "minute").is_empty());
    // The old file has readings that the new one lacks, so it keeps its name.
    assert_eq!(old_rows(&database(&data)), before);
    assert!(!backup_file(&data).exists());
}

#[test]
fn an_existing_backup_is_never_replaced() {
    let (_dir, data) = history(false);
    fs::write(backup_file(&data), "an older backup").unwrap();
    migrate(&data).unwrap();
    assert_eq!(fs::read(backup_file(&data)).unwrap(), b"an older backup");
    assert_eq!(dump(&data.database(), "sample").len(), SAMPLES);
    assert_eq!(dump(&database(&data), "amostra").len(), SAMPLES);
}

#[test]
fn a_file_that_is_not_a_database_is_left_alone() {
    let dir = tempfile::tempdir().unwrap();
    let data = DataDir::new(dir.path());
    fs::write(database(&data), "x".repeat(5000)).unwrap();
    assert!(migrate(&data).is_err());
    assert!(pending(&data));
    assert_eq!(files(&data), ["historico.db"]);
}

#[test]
fn the_weather_cache_moves_with_its_keys() {
    let dir = tempfile::tempdir().unwrap();
    let data = DataDir::new(dir.path());
    let old = weather(&data);
    fs::create_dir_all(&old).unwrap();
    fs::create_dir_all(data.weather()).unwrap();
    fs::write(old.join("2026-01-10.json"), r#"{"obtido":5,"hourly":{"temperature_2m":[1.5,null]}}"#).unwrap();
    fs::write(old.join("2026-01-11.json"), "older").unwrap();
    fs::write(data.weather().join("2026-01-11.json"), "newer").unwrap();
    fs::write(old.join("2026-01-12.json.7-1.tmp"), "").unwrap();
    migrate(&data).unwrap();
    let read = |name: &str| fs::read_to_string(data.weather().join(name)).unwrap();
    assert_eq!(read("2026-01-10.json"), r#"{"fetched":5,"hourly":{"temperature_2m":[1.5,null]}}"#);
    assert_eq!(read("2026-01-11.json"), "newer");
    assert_eq!(fs::read_dir(data.weather()).unwrap().count(), 2);
    assert!(!old.exists());
}

#[test]
fn the_endings_and_an_unknown_note_of_the_log() {
    assert_eq!(ending("ABORTADO: CPU chegou a 90C (limite 90)"), "ABORTED: CPU chegou a 90C (limite 90)");
    assert_eq!(ending("INTERROMPIDO pelo usuario"), "INTERRUPTED pelo usuario");
    assert_eq!(ending("CONCLUIDO"), "DONE");
    assert_eq!(event("SOLTANDO carga"), "RELEASING load");
    assert_eq!(event("something else: repouso"), "something else: repouso");
}
