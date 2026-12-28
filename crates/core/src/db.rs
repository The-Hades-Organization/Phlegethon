//! Schema of `historico.db`. Column names are Portuguese and stay: databases from before the Rust port must open as they are.
use rusqlite::{Connection, OpenFlags};
use std::{path::Path, time::Duration};

/// Sensor columns of `amostra` (raw samples) and `minuto` (per-minute averages), in table order.
pub const COLUMNS: [&str; 16] = [
    "cpu_c",
    "cpu_uso",
    "cpu_mhz",
    "apu_w",
    "gpu_c",
    "gpu_uso",
    "gpu_w",
    "gpu_mhz",
    "gpu_mem_mb",
    "gpu_fan",
    "gpu_motivos",
    "ssd_c",
    "ssd_lido_kbs",
    "ssd_escrito_kbs",
    "ram_mb",
    "swap_mb",
];
/// Stored as integer tenths. `v_amostra` and `v_minuto` convert them back.
pub const TENTHS: [&str; 5] = ["cpu_c", "cpu_uso", "apu_w", "gpu_w", "ssd_c"];
/// Columns that `minuto` also keeps as `max_<column>`, in table order.
pub const PEAKS: [&str; 8] = ["cpu_c", "cpu_uso", "apu_w", "gpu_c", "gpu_uso", "gpu_w", "ssd_c", "ram_mb"];

fn view(column: &str) -> String {
    if TENTHS.contains(&column.strip_prefix("max_").unwrap_or(column)) {
        format!("{column}/10.0 as {column}")
    } else {
        column.into()
    }
}

/// Opens for writing and creates what is missing. `synchronous=full`: a commit survives a power cut.
pub fn open_writer(file: &Path) -> rusqlite::Result<Connection> {
    let db = Connection::open(file)?;
    db.busy_timeout(Duration::from_secs(10))?;
    db.execute_batch("pragma auto_vacuum=incremental; pragma journal_mode=wal; pragma synchronous=full;")?;
    let minute: Vec<String> =
        COLUMNS.iter().map(|c| (*c).into()).chain(PEAKS.iter().map(|c| format!("max_{c}"))).collect();
    let views = |cols: &[String]| cols.iter().map(|c| view(c)).collect::<Vec<_>>().join(",");
    let raw: Vec<String> = COLUMNS.iter().map(|c| (*c).into()).collect();
    db.execute_batch(&format!(
        "create table if not exists amostra(ts integer primary key, boot integer, {});
         create table if not exists minuto(ts integer primary key, boot integer, n integer, {});
         create view if not exists v_amostra as select ts, boot, {} from amostra;
         create view if not exists v_minuto as select ts, boot, n, {} from minuto;
         create table if not exists boot(n integer primary key, id text unique, inicio integer, ultimo integer, fim text);
         create table if not exists evento(ts integer, tipo text, detalhe text, unique(ts,tipo,detalhe));
         create table if not exists uso(inicio integer, fim integer, app text, categoria text, primary key(inicio,app));
         create table if not exists aberto(inicio integer, fim integer, app text, primary key(inicio,app));
         create table if not exists app(classe text primary key, nome text);
         create table if not exists limite_gpu(boot integer primary key, w real);",
        raw.join(","), minute.join(","), views(&raw), views(&minute)
    ))?;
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
        let file = dir.path().join("historico.db");
        drop(open_writer(&file).unwrap());
        let db = open_writer(&file).unwrap();
        db.execute("insert into amostra(ts,cpu_c,gpu_c) values(1,597,51)", []).unwrap();
        db.execute("insert into minuto(ts,n,max_cpu_c) values(0,1,612)", []).unwrap();
        let r = open_reader(&file).unwrap();
        let raw: (f64, i64) =
            r.query_row("select cpu_c,gpu_c from v_amostra", [], |x| Ok((x.get(0)?, x.get(1)?))).unwrap();
        assert_eq!(raw, (59.7, 51));
        let peak: f64 = r.query_row("select max_cpu_c from v_minuto", [], |x| x.get(0)).unwrap();
        assert_eq!(peak, 61.2);
        assert!(r.execute("delete from amostra", []).is_err());
    }
}
