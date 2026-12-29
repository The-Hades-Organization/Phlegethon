//! Schema of the history. `legacy` brings the databases of earlier versions to it.
use rusqlite::{Connection, OpenFlags, TransactionBehavior, ffi};
use std::{path::Path, time::Duration};

pub const FILE: &str = "history.db";
/// `pragma user_version` of the schema below. The histories from before it existed say 0.
pub const VERSION: i64 = 1;

/// Sensor columns of `sample` (raw samples) and `minute` (per-minute averages), in table order.
pub const COLUMNS: [&str; 16] = [
    "cpu_c",
    "cpu_use",
    "cpu_mhz",
    "apu_w",
    "gpu_c",
    "gpu_use",
    "gpu_w",
    "gpu_mhz",
    "gpu_mem_mb",
    "gpu_fan",
    "gpu_reasons",
    "ssd_c",
    "ssd_read_kbs",
    "ssd_written_kbs",
    "ram_mb",
    "swap_mb",
];
/// Stored as integer tenths. `v_sample` and `v_minute` convert them back.
pub const TENTHS: [&str; 6] = ["cpu_c", "cpu_use", "apu_w", "gpu_w", "ssd_c", "gpu_limit_w"];
/// Columns that `minute` also keeps as `max_<column>`, in table order.
pub const PEAKS: [&str; 8] = ["cpu_c", "cpu_use", "apu_w", "gpu_c", "gpu_use", "gpu_w", "ssd_c", "ram_mb"];
/// The last columns of both tables: not readings to average, but the conditions they were taken in.
///
/// `gpu_limit_w` is the power limit in force: in `minute`, the one at the reading behind `max_gpu_w`. `power_source`
/// says what fed the machine. Null is unknown in both.
pub const CONDITIONS: [&str; 2] = ["gpu_limit_w", "power_source"];

fn view(column: &str) -> String {
    if TENTHS.contains(&column.strip_prefix("max_").unwrap_or(column)) {
        format!("{column}/10.0 as {column}")
    } else {
        column.into()
    }
}

/// Creates what is missing of version 0, the schema that `upgrade` starts from. It never changes again.
pub(crate) fn create(db: &Connection) -> rusqlite::Result<()> {
    let minute: Vec<String> =
        COLUMNS.iter().map(|c| (*c).into()).chain(PEAKS.iter().map(|c| format!("max_{c}"))).collect();
    let views = |cols: &[String]| cols.iter().map(|c| view(c)).collect::<Vec<_>>().join(",");
    let raw: Vec<String> = COLUMNS.iter().map(|c| (*c).into()).collect();
    db.execute_batch(&format!(
        "create table if not exists sample(ts integer primary key, boot integer, {});
         create table if not exists minute(ts integer primary key, boot integer, n integer, {});
         create view if not exists v_sample as select ts, boot, {} from sample;
         create view if not exists v_minute as select ts, boot, n, {} from minute;
         create table if not exists boot(n integer primary key, id text unique, started integer, last_seen integer, ending text);
         create table if not exists event(ts integer, kind text, detail text, unique(ts,kind,detail));
         create table if not exists usage(started integer, ended integer, app text, category text, primary key(started,app));
         create table if not exists open_app(started integer, ended integer, app text, primary key(started,app));
         create table if not exists app(class text primary key, name text);
         create table if not exists gpu_limit(boot integer primary key, w real);",
        raw.join(","), minute.join(","), views(&raw), views(&minute)
    ))
}

/// From version 0 to 1. The limit used to be one value for each boot, in `gpu_limit`, which stays as it was and is not
/// written anymore. Nobody knows what fed the machine back then, so `power_source` starts as null.
fn steps() -> Vec<String> {
    let conditions = CONDITIONS.map(view).join(",");
    let names = |columns: &[&str]| columns.iter().map(|c| view(c)).collect::<Vec<_>>().join(",");
    let peaks = PEAKS.map(|c| view(&format!("max_{c}"))).join(",");
    let of_boot = |table| {
        format!(
            "update {table} set gpu_limit_w=(select cast(round(w*10) as integer) from gpu_limit l where l.boot={table}.boot)"
        )
    };
    let mut steps = Vec::new();
    for table in ["sample", "minute"] {
        steps.extend(CONDITIONS.map(|c| format!("alter table {table} add column {c}")));
    }
    steps.extend([
        of_boot("minute"),
        // Only the samples that still have to become a summary. The others already did, and there can be millions.
        format!("{} where ts>=(select coalesce(max(ts),-60)+60 from minute)", of_boot("sample")),
        "drop view v_sample".into(),
        "drop view v_minute".into(),
        format!("create view v_sample as select ts, boot, {}, {conditions} from sample", names(&COLUMNS)),
        format!("create view v_minute as select ts, boot, n, {}, {peaks}, {conditions} from minute", names(&COLUMNS)),
        // Empty on a machine without a battery, which is what a query needs to know at once.
        "create index minute_on_battery_machine on minute(ts) where power_source>0".into(),
        format!("pragma user_version={VERSION}"),
    ]);
    steps
}

fn version(db: &Connection) -> rusqlite::Result<i64> {
    db.query_row("pragma user_version", [], |r| r.get(0))
}

/// Everything in one transaction: whatever stops it leaves the history as it was, and the next start tries again.
/// `reached` runs after each step, and an error from it is an interruption at that point.
fn upgrade(db: &mut Connection, reached: &mut dyn FnMut(usize) -> rusqlite::Result<()>) -> rusqlite::Result<()> {
    if version(db)? == VERSION {
        return Ok(());
    }
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    // Again, now that nothing else can write.
    match version(&tx)? {
        0 => {}
        VERSION => return Ok(()),
        newer => {
            let text = format!("the history is of version {newer}, from a newer Phlegethon than this one ({VERSION})");
            return Err(rusqlite::Error::SqliteFailure(ffi::Error::new(ffi::SQLITE_CANTOPEN), Some(text)));
        }
    }
    create(&tx)?;
    for (i, step) in steps().iter().enumerate() {
        tx.execute_batch(step)?;
        reached(i)?;
    }
    tx.commit()
}

/// Whether the collector still has to bring this history to the current schema.
pub fn outdated(db: &Connection) -> rusqlite::Result<bool> {
    Ok(version(db)? < VERSION)
}

/// Opens for writing, and creates or upgrades the schema. `synchronous=full`: a commit survives a power cut.
pub fn open_writer(file: &Path) -> rusqlite::Result<Connection> {
    let mut db = Connection::open(file)?;
    db.busy_timeout(Duration::from_secs(10))?;
    db.execute_batch("pragma auto_vacuum=incremental; pragma journal_mode=wal; pragma synchronous=full;")?;
    upgrade(&mut db, &mut |_| Ok(()))?;
    Ok(db)
}

pub fn open_reader(file: &Path) -> rusqlite::Result<Connection> {
    let db = Connection::open_with_flags(file, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX)?;
    db.busy_timeout(Duration::from_secs(5))?;
    Ok(db)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn views_undo_the_tenths_and_reopening_is_harmless() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join(FILE);
        drop(open_writer(&file).unwrap());
        let db = open_writer(&file).unwrap();
        db.execute("insert into sample(ts,cpu_c,gpu_c) values(1,597,51)", []).unwrap();
        db.execute("insert into minute(ts,n,max_cpu_c) values(0,1,612)", []).unwrap();
        let r = open_reader(&file).unwrap();
        let raw: (f64, i64) =
            r.query_row("select cpu_c,gpu_c from v_sample", [], |x| Ok((x.get(0)?, x.get(1)?))).unwrap();
        assert_eq!(raw, (59.7, 51));
        let peak: f64 = r.query_row("select max_cpu_c from v_minute", [], |x| x.get(0)).unwrap();
        assert_eq!(peak, 61.2);
        assert!(r.execute("delete from sample", []).is_err());
    }

    /// The schema as 4f2fdfc created it, word by word.
    const VERSION_0: &str = "
pragma auto_vacuum=incremental;
pragma journal_mode=wal;
CREATE TABLE sample(ts integer primary key, boot integer, cpu_c,cpu_use,cpu_mhz,apu_w,gpu_c,gpu_use,gpu_w,gpu_mhz,gpu_mem_mb,gpu_fan,gpu_reasons,ssd_c,ssd_read_kbs,ssd_written_kbs,ram_mb,swap_mb);
CREATE TABLE minute(ts integer primary key, boot integer, n integer, cpu_c,cpu_use,cpu_mhz,apu_w,gpu_c,gpu_use,gpu_w,gpu_mhz,gpu_mem_mb,gpu_fan,gpu_reasons,ssd_c,ssd_read_kbs,ssd_written_kbs,ram_mb,swap_mb,max_cpu_c,max_cpu_use,max_apu_w,max_gpu_c,max_gpu_use,max_gpu_w,max_ssd_c,max_ram_mb);
CREATE VIEW v_sample as select ts, boot, cpu_c/10.0 as cpu_c,cpu_use/10.0 as cpu_use,cpu_mhz,apu_w/10.0 as apu_w,gpu_c,gpu_use,gpu_w/10.0 as gpu_w,gpu_mhz,gpu_mem_mb,gpu_fan,gpu_reasons,ssd_c/10.0 as ssd_c,ssd_read_kbs,ssd_written_kbs,ram_mb,swap_mb from sample;
CREATE VIEW v_minute as select ts, boot, n, cpu_c/10.0 as cpu_c,cpu_use/10.0 as cpu_use,cpu_mhz,apu_w/10.0 as apu_w,gpu_c,gpu_use,gpu_w/10.0 as gpu_w,gpu_mhz,gpu_mem_mb,gpu_fan,gpu_reasons,ssd_c/10.0 as ssd_c,ssd_read_kbs,ssd_written_kbs,ram_mb,swap_mb,max_cpu_c/10.0 as max_cpu_c,max_cpu_use/10.0 as max_cpu_use,max_apu_w/10.0 as max_apu_w,max_gpu_c,max_gpu_use,max_gpu_w/10.0 as max_gpu_w,max_ssd_c/10.0 as max_ssd_c,max_ram_mb from minute;
CREATE TABLE boot(n integer primary key, id text unique, started integer, last_seen integer, ending text);
CREATE TABLE event(ts integer, kind text, detail text, unique(ts,kind,detail));
CREATE TABLE usage(started integer, ended integer, app text, category text, primary key(started,app));
CREATE TABLE open_app(started integer, ended integer, app text, primary key(started,app));
CREATE TABLE app(class text primary key, name text);
CREATE TABLE gpu_limit(boot integer primary key, w real);";
    /// Boot 3 never had a limit. The samples from 3000 on are not in a summary yet.
    const ROWS: &str = "
with recursive t(ts) as (select 0 union all select ts+5 from t where ts<3295)
    insert into sample select ts,1+ts/1200,400+ts%300,30,4000,300,50,7,280+ts%90,900,900,40,4,450,ts,ts+1,8000,0 from t;
insert into minute select ts/60*60,max(boot),count(*),avg(cpu_c),1,2,3,4,5,avg(gpu_w),7,8,9,10,11,12,13,14,15,max(cpu_c),16,17,18,19,max(gpu_w),20,21
    from sample where ts<3000 group by ts/60;
insert into boot values(1,'a',0,1200,'abrupt'),(2,'b',1200,2400,'clean'),(3,'c',2400,3300,null);
insert into gpu_limit values(1,170),(2,142.5);
insert into event values(5,'kernel','Oops');
insert into usage values(60,70,'a','game');
insert into open_app values(60,70,'a');
insert into app values('a','Some Game');";
    const TABLES: [&str; 8] = ["sample", "minute", "boot", "event", "usage", "open_app", "app", "gpu_limit"];

    fn version_0(file: &Path) -> Connection {
        let db = Connection::open(file).unwrap();
        db.execute_batch(VERSION_0).unwrap();
        db.execute_batch(ROWS).unwrap();
        db
    }

    /// Every row of a table as text, without the columns that version 1 added.
    fn rows(db: &Connection, table: &str) -> Vec<String> {
        let mut query = db.prepare(&format!("select * from {table} order by 1,2")).unwrap();
        let old = query.column_names().filter(|c| !CONDITIONS.contains(c)).count();
        let row =
            |r: &rusqlite::Row| (0..old).map(|i| Ok(format!("{:?}", r.get_ref(i)?))).collect::<Result<Vec<_>, _>>();
        query.query_map([], row).unwrap().map(|r| r.unwrap().join("|")).collect()
    }

    fn content(db: &Connection) -> Vec<Vec<String>> {
        TABLES.iter().map(|t| rows(db, t)).collect()
    }

    fn text(db: &Connection, sql: &str) -> String {
        db.query_row(sql, [], |r| r.get::<_, Option<String>>(0)).unwrap().unwrap_or_default()
    }

    /// Names and columns, in order: rows are inserted by position.
    fn shape(db: &Connection) -> String {
        text(
            db,
            "select group_concat(t||'.'||c, ' ') from (select m.name t, i.name c from sqlite_master m,
             pragma_table_info(m.name) i where m.type in ('table','view') order by m.name, i.cid)",
        )
    }

    const LIMITS: &str = "select group_concat(boot||'='||coalesce(w,'?')) from
        (select distinct boot, gpu_limit_w w from v_minute order by boot)";

    #[test]
    fn the_history_of_version_0_keeps_every_row_and_takes_the_limit_of_each_boot() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join(FILE);
        let before = content(&version_0(&file));
        assert!(before.iter().all(|t| !t.is_empty()));
        assert!(outdated(&open_reader(&file).unwrap()).unwrap());
        let db = open_writer(&file).unwrap();
        assert!(!outdated(&db).unwrap());
        assert_eq!(content(&db), before);
        assert_eq!(text(&db, LIMITS), "1=170.0,2=142.5,3=?");
        assert_eq!(text(&db, "select count(power_source)||'' from minute"), "0", "nobody knows it");
        // The same as a new history, down to the order of the columns.
        let fresh = open_writer(&dir.path().join("fresh.db")).unwrap();
        assert_eq!(shape(&db), shape(&fresh));
        drop(db);
        assert_eq!(content(&open_writer(&file).unwrap()), before, "a second start changes nothing");
    }

    #[test]
    fn samples_without_a_summary_take_the_limit_too() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join(FILE);
        version_0(&file).execute("insert into gpu_limit values(3,95)", []).unwrap();
        let db = open_writer(&file).unwrap();
        let sql = "select min(ts)||' '||max(ts)||' '||count(*) from v_sample where gpu_limit_w=95";
        assert_eq!(text(&db, sql), "3000 3295 60");
    }

    #[test]
    fn an_interruption_at_any_step_loses_nothing_and_the_next_start_finishes() {
        let whole = {
            let dir = tempfile::tempdir().unwrap();
            version_0(&dir.path().join(FILE));
            let db = open_writer(&dir.path().join(FILE)).unwrap();
            (content(&db), text(&db, LIMITS), shape(&db))
        };
        for stop in 0..steps().len() {
            let dir = tempfile::tempdir().unwrap();
            let (file, cut) = (dir.path().join(FILE), dir.path().join("cut.db"));
            let mut db = version_0(&file);
            // Pages go to the WAL before the commit, as in a history that does not fit in memory.
            db.execute_batch("pragma cache_size=2").unwrap();
            let before = content(&db);
            let result = upgrade(&mut db, &mut |i| {
                if i < stop {
                    return Ok(());
                }
                // What a power cut would leave on disk at this point.
                for suffix in ["", "-wal"] {
                    let name = |f: &Path| std::path::PathBuf::from(format!("{}{suffix}", f.display()));
                    std::fs::copy(name(&file), name(&cut)).unwrap();
                }
                Err(rusqlite::Error::QueryReturnedNoRows)
            });
            assert!(result.is_err());
            drop(db);
            for file in [&file, &cut] {
                let db = Connection::open(file).unwrap();
                assert_eq!((version(&db).unwrap(), content(&db)), (0, before.clone()), "step {stop}");
                drop(db);
                let db = open_writer(file).unwrap();
                assert_eq!((content(&db), text(&db, LIMITS), shape(&db)), whole, "step {stop}");
                assert_eq!(text(&db, "pragma integrity_check"), "ok");
            }
        }
    }

    #[test]
    fn a_history_of_a_newer_version_is_refused_and_not_touched() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join(FILE);
        version_0(&file).execute_batch("pragma user_version=99").unwrap();
        assert!(open_writer(&file).unwrap_err().to_string().contains("version 99"));
        let db = Connection::open(&file).unwrap();
        assert_eq!((version(&db).unwrap(), rows(&db, "boot").len()), (99, 3));
    }
}
