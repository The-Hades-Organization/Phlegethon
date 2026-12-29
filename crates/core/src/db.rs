//! Schema of the history. `legacy` brings the databases of earlier versions to it.
use rusqlite::{Connection, OpenFlags};
use std::{path::Path, time::Duration};

pub const FILE: &str = "history.db";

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
pub const TENTHS: [&str; 5] = ["cpu_c", "cpu_use", "apu_w", "gpu_w", "ssd_c"];
/// Columns that `minute` also keeps as `max_<column>`, in table order.
pub const PEAKS: [&str; 8] = ["cpu_c", "cpu_use", "apu_w", "gpu_c", "gpu_use", "gpu_w", "ssd_c", "ram_mb"];

fn view(column: &str) -> String {
    if TENTHS.contains(&column.strip_prefix("max_").unwrap_or(column)) {
        format!("{column}/10.0 as {column}")
    } else {
        column.into()
    }
}

/// Creates what is missing.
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

/// Opens for writing and creates what is missing. `synchronous=full`: a commit survives a power cut.
pub fn open_writer(file: &Path) -> rusqlite::Result<Connection> {
    let db = Connection::open(file)?;
    db.busy_timeout(Duration::from_secs(10))?;
    db.execute_batch("pragma auto_vacuum=incremental; pragma journal_mode=wal; pragma synchronous=full;")?;
    create(&db)?;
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
}
