//! What the versions with Portuguese names left on disk: how to read it, and how to move the history to the current
//! format. No other module knows the old words.
use crate::{db, paths::DataDir, testlog};
use anyhow::{Context, Result, ensure};
use rusqlite::{Connection, OpenFlags, backup::Backup};
use std::{
    borrow::Cow,
    fs::{self, File},
    io,
    path::{Path, PathBuf},
    time::Duration,
};

/// User units of the collector and of the load test.
pub const COLLECTOR_UNIT: &str = "phlegethon-coletor.service";
pub const TEST_UNIT: &str = "phlegethon-teste.service";

pub fn test_lock(data: &DataDir) -> PathBuf {
    data.root().join("teste.lock")
}

pub fn collector_lock(data: &DataDir) -> PathBuf {
    data.root().join("coletor.lock")
}

pub fn database(data: &DataDir) -> PathBuf {
    data.root().join("historico.db")
}

fn weather(data: &DataDir) -> PathBuf {
    data.root().join("clima")
}

// ---------- load-test logs, which are never rewritten ----------

pub fn phase(name: &str) -> &str {
    match name {
        "repouso" => "idle",
        "pausa" => "pause",
        "picos" => "bursts",
        "resfriamento" => "cooldown",
        "validacao" => "validation",
        // Not a phase: what a phase that toggles lets go of and applies again.
        "carga" => "load",
        same => same,
    }
}

/// `<word> <phase>`, sometimes followed by `: <text>`. The text is for the person and stays as it is.
pub fn event(text: &str) -> Cow<'_, str> {
    let (word, rest) = text.split_once(' ').unwrap_or((text, ""));
    let word = match word {
        "INICIANDO" => testlog::STARTING,
        "SOLTANDO" => testlog::RELEASING,
        "APLICANDO" => testlog::APPLYING,
        "FIM" => testlog::END,
        "PULANDO" => testlog::SKIPPED,
        "CARGA" => testlog::AMOUNT,
        _ => return text.into(),
    };
    let (name, note) = rest.split_at(rest.find(": ").unwrap_or(rest.len()));
    format!("{word} {}{note}", phase(name)).into()
}

/// The last line of a log, without the `# `.
pub fn ending(text: &str) -> Cow<'_, str> {
    let words = [("CONCLUIDO", testlog::DONE), ("ABORTADO", testlog::ABORTED), ("INTERROMPIDO", testlog::INTERRUPTED)];
    words.iter().find_map(|(old, new)| Some(format!("{new}{}", text.strip_prefix(old)?).into())).unwrap_or(text.into())
}

// ---------- database ----------

struct Table {
    old: &'static str,
    new: &'static str,
    /// Only the columns that change their name.
    columns: &'static [(&'static str, &'static str)],
}

const TABLES: [Table; 8] = [
    Table {
        old: "amostra",
        new: "sample",
        columns: &[
            ("cpu_uso", "cpu_use"),
            ("gpu_uso", "gpu_use"),
            ("gpu_motivos", "gpu_reasons"),
            ("ssd_lido_kbs", "ssd_read_kbs"),
            ("ssd_escrito_kbs", "ssd_written_kbs"),
        ],
    },
    Table {
        old: "minuto",
        new: "minute",
        columns: &[
            ("cpu_uso", "cpu_use"),
            ("gpu_uso", "gpu_use"),
            ("gpu_motivos", "gpu_reasons"),
            ("ssd_lido_kbs", "ssd_read_kbs"),
            ("ssd_escrito_kbs", "ssd_written_kbs"),
            ("max_cpu_uso", "max_cpu_use"),
            ("max_gpu_uso", "max_gpu_use"),
        ],
    },
    Table { old: "boot", new: "boot", columns: &[("inicio", "started"), ("ultimo", "last_seen"), ("fim", "ending")] },
    Table { old: "evento", new: "event", columns: &[("tipo", "kind"), ("detalhe", "detail")] },
    Table { old: "uso", new: "usage", columns: &[("inicio", "started"), ("fim", "ended"), ("categoria", "category")] },
    Table { old: "aberto", new: "open_app", columns: &[("inicio", "started"), ("fim", "ended")] },
    Table { old: "app", new: "app", columns: &[("classe", "class"), ("nome", "name")] },
    Table { old: "limite_gpu", new: "gpu_limit", columns: &[] },
];

/// Stored words, as `(table, column, old, new)` with the current names.
const VALUES: [(&str, &str, &str, &str); 8] = [
    ("boot", "ending", "abrupto", "abrupt"),
    ("boot", "ending", "limpo", "clean"),
    ("usage", "category", "jogo", "game"),
    ("usage", "category", "navegador", "browser"),
    ("usage", "category", "mídia", "media"),
    ("usage", "category", "comunicação", "communication"),
    ("usage", "category", "produtividade", "productivity"),
    ("usage", "category", "outro", "other"),
];

/// Whether there is a history that the collector has not migrated yet.
pub fn pending(data: &DataDir) -> bool {
    database(data).exists() && !data.database().exists()
}

/// Brings the data of an earlier version to the current names. Only for the collector, with its lock held. The result
/// has the first schema with these names, and `db::open_writer` upgrades it like any other history.
///
/// The old database is never written to: a copy is migrated and takes the new name in one step once it is complete, so
/// at any moment either the old history or the new one is whole. The old file then stays as a backup.
pub fn migrate(data: &DataDir) -> Result<()> {
    if let Err(e) = move_weather(data) {
        // It is a cache: what is missing is fetched again.
        eprintln!("weather cache of the earlier version: {e}");
    }
    let result = migrate_database(data, &mut |_| Ok(()));
    if result.is_err() {
        // On a full disk, a partial copy would only make it worse.
        let _ = remove_database(&copy_file(data));
    }
    result.context("migrating the history of the earlier version, which was not changed")
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Step {
    Copied,
    Translated,
    Published,
    Retired,
}

fn copy_file(data: &DataDir) -> PathBuf {
    data.root().join("history.db.migrating")
}

fn backup_file(data: &DataDir) -> PathBuf {
    data.root().join("history.before-migration.db")
}

/// `reached` runs after each step, and an error from it leaves everything as a crash at that point would.
fn migrate_database(data: &DataDir, reached: &mut dyn FnMut(Step) -> Result<()>) -> Result<()> {
    let (old, new, copy) = (database(data), data.database(), copy_file(data));
    // Left by an attempt that did not finish.
    remove_database(&copy)?;
    if !old.exists() {
        return Ok(());
    }
    if !new.exists() {
        let source = open(&old)?;
        let mut db = Connection::open(&copy)?;
        Backup::new(&source, &mut db)?.run_to_completion(i32::MAX, Duration::from_millis(100), None)?;
        // Without a WAL, the copy is a single file that can change its name.
        let mode: String = db.query_row("pragma journal_mode=delete", [], |r| r.get(0))?;
        ensure!(mode == "delete", "the copy stayed in {mode} mode");
        let before = content(&source, |t| t.old)?;
        check(&db)?;
        ensure!(content(&db, |t| t.old)? == before, "the copy differs from the original");
        reached(Step::Copied)?;

        translate(&mut db)?;
        check(&db)?;
        ensure!(content(&db, |t| t.new)? == before, "the migrated history differs from the original");
        drop((source, db));
        File::open(&copy)?.sync_all()?;
        reached(Step::Translated)?;

        // SQLite would replay a WAL left by another database of this name.
        remove_side_files(&new)?;
        // Unlike a rename, this fails if the name is taken.
        fs::hard_link(&copy, &new).with_context(|| new.display().to_string())?;
        sync_dir(data)?;
        reached(Step::Published)?;
        remove_database(&copy)?;
        eprintln!("history migrated to {}", new.display());
    }
    if let Err(e) = retire(data) {
        eprintln!("{} stays where it is: {e:#}", old.display());
    }
    reached(Step::Retired)
}

/// Gives the old file the name of a backup, unless it has something that the new one does not.
fn retire(data: &DataDir) -> Result<()> {
    let (old, backup) = (database(data), backup_file(data));
    ensure!(!backup.exists(), "{} already exists", backup.display());
    let db = open(&data.database())?;
    db.execute("attach ? as old", [old.to_str().context("the path is not UTF-8")?])?;
    // The size cap only takes the oldest samples of the new database, and never a minute.
    let more: bool = db.query_row(
        "select exists(select 1 from old.minuto where ts not in (select ts from minute))
             or exists(select 1 from old.amostra where ts>=(select min(ts) from sample)
                       and ts not in (select ts from sample))",
        [],
        |r| r.get(0),
    )?;
    ensure!(!more, "it has readings that {} does not, from an earlier version that ran again", db::FILE);
    drop(db);
    // Fails while something else is reading it. The next start tries again.
    let mode: String = open(&old)?.query_row("pragma journal_mode=delete", [], |r| r.get(0))?;
    ensure!(mode == "delete", "it is in use");
    fs::rename(&old, &backup)?;
    sync_dir(data)?;
    eprintln!("the file from before the migration is now {}", backup.display());
    Ok(())
}

/// Never creates the file.
fn open(file: &Path) -> Result<Connection> {
    let db = Connection::open_with_flags(file, OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX)
        .with_context(|| file.display().to_string())?;
    db.busy_timeout(Duration::from_secs(2))?;
    Ok(db)
}

fn check(db: &Connection) -> Result<()> {
    let answer: String = db.query_row("pragma integrity_check", [], |r| r.get(0))?;
    ensure!(answer == "ok", "integrity check: {answer}");
    Ok(())
}

/// For each table, the number of rows and, for each column, how many values it has and their sum.
fn content(db: &Connection, name: fn(&Table) -> &'static str) -> Result<Vec<Option<Vec<f64>>>> {
    let of_table = |table: &Table| -> Result<Option<Vec<f64>>> {
        let name = name(table);
        let columns = columns(db, name)?;
        // The oldest histories do not have every table, and the migration creates the missing ones empty.
        if columns.is_empty() {
            return Ok(None);
        }
        let sums: String = columns.iter().map(|c| format!(",count({c}),total({c})")).collect();
        let row = db.query_row(&format!("select count(*){sums} from {name}"), [], |r| {
            (0..=2 * columns.len()).map(|i| r.get(i)).collect::<rusqlite::Result<Vec<f64>>>()
        })?;
        Ok((row[0] > 0.0).then_some(row))
    };
    TABLES.iter().map(of_table).collect()
}

/// Empty if there is no such table.
fn columns(db: &Connection, table: &str) -> rusqlite::Result<Vec<String>> {
    db.prepare("select name from pragma_table_info(?)")?.query_map([table], |r| r.get(0))?.collect()
}

fn translate(db: &mut Connection) -> Result<()> {
    let tx = db.transaction()?;
    tx.execute_batch("drop view if exists v_amostra; drop view if exists v_minuto;")?;
    for table in &TABLES {
        let columns = columns(&tx, table.old)?;
        if columns.is_empty() {
            continue;
        }
        for (old, new) in table.columns {
            tx.execute_batch(&format!("alter table {} rename column {old} to {new}", table.old))?;
        }
        if table.old != table.new {
            tx.execute_batch(&format!("alter table {} rename to {}", table.old, table.new))?;
        }
    }
    db::create(&tx)?;
    for (table, column, old, new) in VALUES {
        tx.execute(&format!("update {table} set {column}=? where {column}=?"), [new, old])?;
    }
    tx.commit()?;
    Ok(())
}

fn remove_if_there(file: &Path) -> io::Result<()> {
    match fs::remove_file(file) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

fn remove_side_files(database: &Path) -> io::Result<()> {
    ["-journal", "-wal", "-shm"].iter().try_for_each(|suffix| {
        let mut name = database.as_os_str().to_owned();
        name.push(suffix);
        remove_if_there(Path::new(&name))
    })
}

fn remove_database(file: &Path) -> io::Result<()> {
    remove_if_there(file)?;
    remove_side_files(file)
}

fn sync_dir(data: &DataDir) -> io::Result<()> {
    File::open(data.root())?.sync_all()
}

// ---------- weather cache ----------

fn move_weather(data: &DataDir) -> io::Result<()> {
    let (old, new) = (weather(data), data.weather());
    if !old.is_dir() {
        return Ok(());
    }
    fs::create_dir_all(&new)?;
    for entry in fs::read_dir(&old)? {
        let (file, name) = entry.map(|e| (e.path(), e.file_name()))?;
        if file.extension().is_some_and(|e| e == "json") && !new.join(&name).exists() {
            // The only two keys of ours. The rest is the answer of Open-Meteo, all numbers and dates.
            let text =
                fs::read_to_string(&file)?.replace("\"obtido\"", "\"fetched\"").replace("\"fonte\"", "\"source\"");
            let temporary = new.join(&name).with_extension("migrating.tmp");
            fs::write(&temporary, text)?;
            fs::rename(&temporary, new.join(&name))?;
        }
        fs::remove_file(file)?;
    }
    fs::remove_dir(old)
}

// ---------- simulated week ----------

pub fn has_demo(data: &DataDir) -> bool {
    pending(&data.demo())
}

/// It is generated again instead of migrated. `demo` is the root of the simulated data itself.
pub fn remove_demo(demo: &DataDir) -> io::Result<()> {
    remove_database(&database(demo))?;
    remove_if_there(&demo.root().join("LEIA-ME.txt"))?;
    match fs::remove_dir_all(weather(demo)) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests;
