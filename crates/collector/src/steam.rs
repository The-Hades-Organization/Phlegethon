//! Steam games, by their `reaper` process, and their names, by the app manifests.
use std::{collections::BTreeMap, fs, path::Path};

/// Steam's `reaper` lives as long as the game, or the game's launcher.
pub fn running(proc: &Path, boot: f64) -> BTreeMap<String, i64> {
    // SAFETY: sysconf has no preconditions.
    let ticks = unsafe { libc::sysconf(libc::_SC_CLK_TCK) }.max(1) as f64;
    let mut games = BTreeMap::new();
    for entry in fs::read_dir(proc).into_iter().flatten().flatten() {
        if !entry.file_name().as_encoded_bytes()[0].is_ascii_digit() {
            continue;
        }
        // A process may leave at any moment; then it is simply not running.
        let dir = entry.path();
        let Some(id) = fs::read(dir.join("cmdline")).ok().and_then(|c| app_id(&c)) else { continue };
        let Some(start) = fs::read_to_string(dir.join("stat")).ok().and_then(|s| start_ticks(&s)) else { continue };
        let start = (boot + start / ticks) as i64;
        games.entry(format!("steam_app_{id}")).and_modify(|s: &mut i64| *s = start.min(*s)).or_insert(start);
    }
    games
}

/// `.../reaper SteamLaunch AppId=123 ...`
fn app_id(cmdline: &[u8]) -> Option<String> {
    let mut args = cmdline.split(|b| *b == 0);
    while let Some(arg) = args.next() {
        if arg.ends_with(b"reaper") {
            let mut rest = args.clone();
            if rest.next() == Some(b"SteamLaunch")
                && let Some(id) = rest.next().and_then(|a| a.strip_prefix(b"AppId="))
            {
                let digits: String = id.iter().take_while(|b| b.is_ascii_digit()).map(|b| char::from(*b)).collect();
                return (!digits.is_empty()).then_some(digits);
            }
        }
    }
    None
}

/// Field 22 of `/proc/<pid>/stat`. The process name, field 2, may contain spaces and parentheses.
fn start_ticks(stat: &str) -> Option<f64> {
    stat.rsplit_once(')')?.1.split_whitespace().nth(19)?.parse().ok()
}

/// `(steam_app_<id>, name)` of the installed games.
pub fn names(steamapps: &Path) -> Vec<(String, String)> {
    let manifests = fs::read_dir(steamapps).into_iter().flatten().flatten().filter(|e| {
        let name = e.file_name();
        name.to_str().is_some_and(|n| n.starts_with("appmanifest_") && n.ends_with(".acf"))
    });
    manifests
        .filter_map(|e| {
            let text = fs::read_to_string(e.path()).ok()?;
            let id = field(&text, "appid").filter(|i| i.bytes().all(|b| b.is_ascii_digit()))?;
            Some((format!("steam_app_{id}"), field(&text, "name")?.to_owned()))
        })
        .collect()
}

/// First `"key"  "value"` line.
fn field<'a>(manifest: &'a str, key: &str) -> Option<&'a str> {
    manifest.lines().find_map(|line| {
        let mut parts = line.split('"').skip(1);
        (parts.next()? == key).then(|| parts.nth(1)).flatten().filter(|v| !v.is_empty())
    })
}
