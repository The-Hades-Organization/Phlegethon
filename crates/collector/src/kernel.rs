//! Records serious kernel errors the moment they appear, since the machine may go down right after.
use crate::stop::{Next, Stop};
use phlegethon_core::db;
use regex::Regex;
use rusqlite::Connection;
use std::{
    io::BufReader,
    path::Path,
    process::{Child, Command, Stdio},
    time::Duration,
};

const RETRY: Duration = Duration::from_secs(30);

const SERIOUS: &str = "(?i)NVRM: Xid|Hardware Error|nvme.*(timeout|reset|abort)|I/O error|lockup|Oops|fallen off\
    |AER:.*error|PCIe Bus Error|BTRFS.*(error|corrupt)|Out of memory|thermal.*(critical|shutdown)";

/// PCIe errors that the link already recovered from. The word boundary is what keeps "Uncorrectable" and "Uncorrected"
/// out of this. "Error of this Agent" is a detail that follows errors of any severity and does not say which one.
const CORRECTED: &str = r"(?i)(AER|PCIe Bus Error):.*(\bcorrect(ed|able)\b|Error of this Agent)";

struct Filter {
    serious: Regex,
    corrected: Regex,
}

impl Filter {
    fn new() -> Result<Self, regex::Error> {
        Ok(Self { serious: Regex::new(SERIOUS)?, corrected: Regex::new(CORRECTED)? })
    }
    fn keeps(&self, message: &str) -> bool {
        self.serious.is_match(message) && !self.corrected.is_match(message)
    }
}

/// Follows the kernel log until the stop. Each start replays the whole boot, and the table ignores repeats.
pub fn watch(database: &Path, stop: &Stop) {
    let mut last_error = String::new();
    loop {
        if let Err(e) = follow(database, stop) {
            let e = e.to_string();
            if e != last_error {
                eprintln!("kernel: {e}");
                last_error = e;
            }
        }
        if stop.wait(RETRY) {
            return;
        }
    }
}

/// Ends with its owner, on every path out.
struct Journal(Child);

impl Drop for Journal {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn follow(database: &Path, stop: &Stop) -> anyhow::Result<()> {
    let filter = Filter::new()?;
    let db = db::open_writer(database)?;
    let mut journal = Journal(
        Command::new("journalctl")
            .args(["-k", "-b", "-n", "all", "-f", "-o", "json", "--output-fields=MESSAGE"])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .spawn()?,
    );
    let Some(out) = journal.0.stdout.take() else { return Ok(()) };
    let mut lines = BufReader::new(out);
    let mut line = Vec::new();
    loop {
        match stop.next_line(&mut lines, &mut line)? {
            Next::Stop => return Ok(()),
            Next::End => anyhow::bail!("journalctl ended: {}", journal.0.wait()?),
            Next::Line => {}
        }
        if let Some((ts, message)) = serious(&filter, &line) {
            record(&db, ts, &message)?;
        }
    }
}

fn record(db: &Connection, ts: i64, message: &str) -> rusqlite::Result<()> {
    db.execute("insert or ignore into event values(?,'kernel',?)", (ts, message)).map(|_| ())
}

/// Time and text of a journal entry that matters. A message that is not UTF-8 comes as an array and is skipped.
fn serious(filter: &Filter, json: &[u8]) -> Option<(i64, String)> {
    let entry: serde_json::Value = serde_json::from_slice(json).ok()?;
    let message = entry.get("MESSAGE")?.as_str().filter(|m| filter.keeps(m))?;
    let micros: i64 = entry.get("__REALTIME_TIMESTAMP")?.as_str()?.parse().ok()?;
    Some((micros / 1_000_000, message.chars().take(300).collect()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_only_serious_messages_and_only_once() {
        let filter = Filter::new().unwrap();
        let entry = |message: &str| format!(r#"{{"__REALTIME_TIMESTAMP":"1800000000123456","MESSAGE":{message}}}"#);
        let find = |message: &str| serious(&filter, entry(message).as_bytes());
        for harmless in [r#""usb 1-1: new device""#, r#""nvme nvme0: 16/0/0 queues""#, "[1,2]", "null"] {
            assert_eq!(find(harmless), None, "{harmless}");
        }
        assert_eq!(serious(&filter, b"-- cut in the middle"), None);
        let bad =
            ["NVRM: Xid (PCI:0): 79", "mce: [hardware error]: x", "nvme nvme0: I/O 5 timeout", "BTRFS info: corrupt 1"];
        for message in bad {
            assert_eq!(find(&format!("{message:?}")), Some((1_800_000_000, message.into())));
        }
        let long = "Oops é".repeat(100);
        assert_eq!(find(&format!("{long:?}")).unwrap().1.chars().count(), 300);

        let dir = tempfile::tempdir().unwrap();
        let db = db::open_writer(&dir.path().join("history.db")).unwrap();
        for _ in 0..2 {
            record(&db, 1, "Oops").unwrap();
        }
        assert_eq!(db.query_row("select count(*) from event", [], |r| r.get::<_, i64>(0)).unwrap(), 1);
    }

    #[test]
    fn a_pcie_error_that_was_corrected_is_not_serious() {
        let filter = Filter::new().unwrap();
        for corrected in [
            "pcieport 0000:00:01.1: AER: Correctable Error message received from 0000:01:00.0",
            "pcieport 0000:00:01.1: AER: Multiple Corrected error received: 0000:01:00.0",
            "pcieport 0000:00:01.1: AER: PCIe Bus Error: severity=Correctable, type=Data Link Layer, (Receiver ID)",
            "pcieport 0000:00:01.1: PCIe Bus Error: severity=Corrected, type=Physical Layer, (Receiver ID)",
            "pcieport 0000:00:01.1: AER:   Error of this Agent is reported first",
        ] {
            assert!(!filter.keeps(corrected), "{corrected}");
        }
        for serious in [
            "pcieport 0000:00:01.1: AER: Uncorrectable (Non-Fatal) error message received from 0000:01:00.0",
            "pcieport 0000:00:01.1: AER: Multiple Uncorrected (Fatal) error received: 0000:01:00.0",
            "pcieport 0000:00:01.1: AER: PCIe Bus Error: severity=Uncorrectable (Fatal), type=Transaction Layer",
            "pcieport 0000:00:01.1: PCIe Bus Error: severity=Uncorrected (Non-Fatal), type=Transaction Layer",
            "pcieport 0000:00:01.1: AER: some error without a severity",
            // Only PCIe is left out: a disk that had to correct a read is still worth knowing.
            "BTRFS info (device sda1): read error corrected: ino 1 off 0",
        ] {
            assert!(filter.keeps(serious), "{serious}");
        }
    }
}
