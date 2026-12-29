//! Steam games, by their `reaper` process, and their names, by the app manifests.
use std::{
    collections::{BTreeMap, BTreeSet, HashMap},
    fs,
    path::{Path, PathBuf},
    time::SystemTime,
};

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

/// The names of the installed games. Remembers what it read, so a round without changes only lists the folders.
#[derive(Default)]
pub struct Names {
    read: HashMap<PathBuf, SystemTime>,
}

impl Names {
    /// `(steam_app_<id>, name)` of the manifests that are new or changed since the last call.
    pub fn changed(&mut self, roots: &[PathBuf]) -> Vec<(String, String)> {
        let files = libraries(roots).into_iter().filter_map(|dir| fs::read_dir(dir).ok()).flatten().flatten();
        let mut names = Vec::new();
        for file in files {
            let name = file.file_name();
            if !name.to_str().is_some_and(|n| n.starts_with("appmanifest_") && n.ends_with(".acf")) {
                continue;
            }
            let (path, Ok(modified)) = (file.path(), file.metadata().and_then(|m| m.modified())) else { continue };
            if self.read.get(&path) == Some(&modified) {
                continue;
            }
            // One that Steam is still writing is not remembered, so the next round reads it again.
            if let Some(game) = fs::read_to_string(&path).ok().and_then(|text| game(&text)) {
                names.push(game);
                self.read.insert(path, modified);
            }
        }
        names
    }

    /// Reads everything again next time, for when the names could not be saved.
    pub fn forget(&mut self) {
        self.read.clear();
    }
}

/// The `steamapps` folder of each library, once each: the roots are often links to one another, and each one lists
/// itself too. A library on a disk that is not mounted does not resolve and is skipped.
fn libraries(roots: &[PathBuf]) -> BTreeSet<PathBuf> {
    let steamapps = |folder: &Path| folder.join("steamapps").canonicalize().ok();
    let mut found: BTreeSet<PathBuf> = roots.iter().filter_map(|root| steamapps(root)).collect();
    for root in found.clone() {
        let list = fs::read_to_string(root.join("libraryfolders.vdf")).unwrap_or_default();
        found.extend(fields(&list, "path").filter_map(|path| steamapps(Path::new(&path.replace(r"\\", r"\")))));
    }
    found
}

fn game(manifest: &str) -> Option<(String, String)> {
    let id = fields(manifest, "appid").next().filter(|i| i.bytes().all(|b| b.is_ascii_digit()))?;
    Some((format!("steam_app_{id}"), fields(manifest, "name").next()?.to_owned()))
}

/// Values of the `"key"  "value"` lines.
fn fields<'a>(text: &'a str, key: &str) -> impl Iterator<Item = &'a str> {
    text.lines().filter_map(move |line| {
        let mut parts = line.split('"').skip(1);
        (parts.next()? == key).then(|| parts.nth(1)).flatten().filter(|v| !v.is_empty())
    })
}
