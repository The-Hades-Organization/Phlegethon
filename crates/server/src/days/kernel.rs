//! The kernel errors of a day, with the repeats of a message as one line.
use super::Interval;
use regex::{Captures, Regex};
use rusqlite::Connection;
use serde::Serialize;
use std::{collections::HashMap, sync::LazyLock};

/// Occurrences closer than this are one span on the timeline.
const JOIN_S: i64 = 120;

/// What was logged. It says nothing about the cause.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KernelError {
    /// As logged the first time.
    pub text: String,
    /// How many were recorded. The collector keeps one of each identical message per second.
    pub count: usize,
    /// The addresses, process ids and quantities were not the same in every repeat.
    pub varies: bool,
    /// A PCIe error that the link corrected by itself. Current builds do not record these, older ones did.
    pub corrected: bool,
    pub first: String,
    pub last: String,
    /// When it happened. Empty for the corrected ones, which do not go on the timeline.
    pub intervals: Vec<Interval>,
}

/// The same rule that keeps these messages out of the record in `crates/collector/src/kernel.rs`.
static CORRECTED: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)(AER|PCIe Bus Error):.*(\bcorrect(ed|able)\b|Error of this Agent)").expect("valid pattern")
});

/// Splits a message into what tells one error from another and what changes at every repeat. When in doubt a number
/// that follows a known label stays: two lines for one error are better than one line that hides another error.
static TOKENS: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?ix)
        (?P<keep>
            \b[0-9a-f]{4}:[0-9a-f]{2}:[0-9a-f]{2}(?:\.[0-7])?\b                     # PCI address
          | \[[0-9a-f]{4}:[0-9a-f]{4}\]                                             # PCI vendor and device
          | \bXid\s*\([^)]*\):\s*\d+                                                # NVIDIA error code
          | \bBank\s+\d+:\s*[0-9a-f]+\b                                             # machine check
          | \w*status(?:/mask)?(?:\[[^\]]*\])?\s*[:=]\s*(?:0x)?[0-9a-f]+(?:/[0-9a-f]+)?\b
          | \b(?:code|errno|err|error|sct|sc|cpu)[\s:=\#]{1,2}(?:0x[0-9a-f]+|-?\d+)\b
          | \bOops:\s*[0-9a-f]+\b
        )
        | (?P<vary> \b0x[0-9a-f_]+ | \b\d[0-9a-f]*\b )
        | (?P<hex> \b[0-9a-f]{8,}\b )
        | [a-z_]\w*                                                                 # words and names: nvme0n1, sda1
        | (?P<digits> \d+ )",
    )
    .expect("valid pattern")
});

fn key(message: &str) -> String {
    let replace = |c: &Captures| {
        let varies = c.name("vary").or(c.name("digits")).is_some()
            || c.name("hex").is_some_and(|m| m.as_str().bytes().any(|b| b.is_ascii_digit()));
        if varies { "#".into() } else { c[0].to_owned() }
    };
    TOKENS.replace_all(message, replace).into_owned()
}

struct Group {
    text: String,
    count: usize,
    varies: bool,
    corrected: bool,
    spans: Vec<(i64, i64)>,
}

/// In the order they first appeared, the corrected ones last.
pub(super) fn errors(
    db: &Connection,
    range: (i64, i64),
    local: impl Fn(i64) -> String,
) -> rusqlite::Result<Vec<KernelError>> {
    let mut groups: Vec<Group> = Vec::new();
    let mut known: HashMap<String, usize> = HashMap::new();
    let mut query = db.prepare(
        "select ts,detail from event where kind='kernel' and detail is not null and ts>=? and ts<? order by ts,rowid",
    )?;
    let mut rows = query.query([range.0, range.1])?;
    while let Some(row) = rows.next()? {
        let (ts, text): (i64, String) = (row.get(0)?, row.get(1)?);
        let at = *known.entry(key(&text)).or_insert(groups.len());
        let Some(group) = groups.get_mut(at) else {
            let corrected = CORRECTED.is_match(&text);
            groups.push(Group { text, count: 1, varies: false, corrected, spans: vec![(ts, ts)] });
            continue;
        };
        group.count += 1;
        group.varies |= group.text != text;
        match group.spans.last_mut() {
            Some(last) if ts - last.1 < JOIN_S => last.1 = ts,
            _ => group.spans.push((ts, ts)),
        }
    }
    groups.sort_by_key(|g| g.corrected);
    let error = |g: Group| {
        let (first, last) = (g.spans.first()?.0, g.spans.last()?.1);
        let spans = if g.corrected { Vec::new() } else { g.spans };
        Some(KernelError {
            text: g.text,
            count: g.count,
            varies: g.varies,
            corrected: g.corrected,
            first: local(first),
            last: local(last),
            intervals: spans.into_iter().map(|(a, z)| Interval { start: local(a), end: local(z) }).collect(),
        })
    };
    Ok(groups.into_iter().filter_map(error).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn repeats_differ_only_in_addresses_ids_and_quantities() {
        for (a, b) in [
            (
                "NVRM: Xid (PCI:0000:01:00): 31, pid=4242, name=game.exe, Ch 0000000e, MMU Fault: faulted @ 0x7f_12345000",
                "NVRM: Xid (PCI:0000:01:00): 31, pid=977, name=game.exe, Ch 00000016, MMU Fault: faulted @ 0x3a_ff000000",
            ),
            ("nvme nvme0: I/O 5 QID 3 timeout, aborting", "nvme nvme0: I/O 812 QID 11 timeout, aborting"),
            (
                "I/O error, dev sda, sector 2048 op 0x0:(READ) flags 0x80700",
                "I/O error, dev sda, sector 99120 op 0x0:(READ) flags 0x0",
            ),
            (
                "watchdog: BUG: soft lockup - CPU#3 stuck for 22s! [kworker/3:1:88]",
                "watchdog: BUG: soft lockup - CPU#3 stuck for 45s! [kworker/3:2:91]",
            ),
            (
                "Out of memory: Killed process 10 (chrome) total-vm:12kB",
                "Out of memory: Killed process 1234 (chrome) total-vm:9kB",
            ),
            ("mce: [Hardware Error]: TSC 0 ADDR 1ffffc0a01", "mce: [Hardware Error]: TSC 5f3a ADDR 1ffffc0b77"),
            ("Oops: 0002 [#1] PREEMPT SMP", "Oops: 0002 [#2] PREEMPT SMP"),
        ] {
            assert_eq!(key(a), key(b));
        }
    }

    #[test]
    fn another_device_code_or_program_is_another_error() {
        for (a, b) in [
            ("NVRM: Xid (PCI:0000:01:00): 31, pid=1", "NVRM: Xid (PCI:0000:01:00): 79, pid=1"),
            ("NVRM: Xid (PCI:0000:01:00): 31, pid=1", "NVRM: Xid (PCI:0000:0b:00): 31, pid=1"),
            ("nvme nvme0: I/O 5 QID 3 timeout", "nvme nvme1: I/O 5 QID 3 timeout"),
            ("nvme nvme0: I/O 5 QID 3 timeout, aborting", "nvme nvme0: I/O 5 QID 3 timeout, reset controller"),
            ("I/O error, dev sda1, sector 1 op 0x0:(READ)", "I/O error, dev sda2, sector 1 op 0x0:(READ)"),
            ("I/O error, dev sda, sector 1 op 0x0:(READ)", "I/O error, dev sda, sector 1 op 0x1:(WRITE)"),
            ("nvme0n1: I/O Error (sct 0x0 / sc 0x2)", "nvme0n1: I/O Error (sct 0x0 / sc 0x80)"),
            (
                "mce: [Hardware Error]: CPU 3: Machine Check: 0 Bank 5: bea0000000000108",
                "mce: [Hardware Error]: CPU 3: Machine Check: 0 Bank 1: bea0000000000108",
            ),
            (
                "[Hardware Error]: CPU:3 (19:61:2) MC5_STATUS[-|UE]: 0xbea0000000000108",
                "[Hardware Error]: CPU:3 (19:61:2) MC5_STATUS[-|UE]: 0xbea0000001000108",
            ),
            ("BTRFS error (device sda1): errno=-5 IO failure", "BTRFS error (device sda1): errno=-30 IO failure"),
            ("watchdog: BUG: soft lockup - CPU#3 stuck for 22s!", "watchdog: BUG: soft lockup - CPU#4 stuck for 22s!"),
            ("Oops: 0000 [#1] SMP", "Oops: 0002 [#1] SMP"),
            ("Killed process 1 (chrome) Out of memory", "Killed process 1 (steam) Out of memory"),
        ] {
            assert_ne!(key(a), key(b));
        }
    }
}
