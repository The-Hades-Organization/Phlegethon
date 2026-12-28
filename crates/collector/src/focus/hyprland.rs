//! Hyprland's sockets: the event stream, and one request for the window that is already in focus.
use super::Change;
use crate::stop::{Next, Stop};
use phlegethon_core::time;
use std::{
    fs,
    io::{self, BufReader, Read, Write},
    os::unix::net::UnixStream,
    path::{Path, PathBuf},
    sync::mpsc::Sender,
    time::Duration,
};

const TIMEOUT: Duration = Duration::from_secs(2);

pub struct Hyprland {
    /// One directory per instance, dead ones included.
    pub instances: PathBuf,
    /// The collector may start long before the compositor, and outlive it.
    pub retry: Duration,
}

impl Hyprland {
    pub fn real() -> Self {
        let runtime = std::env::var_os("XDG_RUNTIME_DIR").map_or_else(
            // SAFETY: getuid has no preconditions and cannot fail.
            || PathBuf::from(format!("/run/user/{}", unsafe { libc::getuid() })),
            PathBuf::from,
        );
        Self { instances: runtime.join("hypr"), retry: Duration::from_secs(10) }
    }

    /// The newest instance that answers. The environment is no help: a lingering service does not have the signature.
    fn connect(&self) -> Option<(PathBuf, UnixStream)> {
        let mut found: Vec<_> = fs::read_dir(&self.instances)
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|e| Some((fs::metadata(e.path().join(".socket2.sock")).ok()?.modified().ok()?, e.path())))
            .collect();
        found.sort();
        found.into_iter().rev().find_map(|(_, dir)| {
            let events = UnixStream::connect(dir.join(".socket2.sock")).ok()?;
            Some((dir, events))
        })
    }
}

/// Sends every focus change until the stop, reconnecting when the compositor restarts.
pub fn watch(hyprland: &Hyprland, changes: &Sender<Change>, stop: &Stop) {
    let send = |app| changes.send(Change { ts: time::now(), app }).is_ok();
    loop {
        if let Some((dir, events)) = hyprland.connect() {
            // Subscribed first, so a change between the two is not lost.
            let current = active_window(&dir).ok().flatten();
            let goes_on = send(current) && follow(events, &send, stop) && send(None);
            if !goes_on {
                return;
            }
        }
        if stop.wait(hyprland.retry) {
            return;
        }
    }
}

/// False when there is nobody left to send to.
fn follow(events: UnixStream, send: &impl Fn(Option<String>) -> bool, stop: &Stop) -> bool {
    let mut events = BufReader::new(events);
    let mut line = Vec::new();
    while matches!(stop.next_line(&mut events, &mut line), Ok(Next::Line)) {
        if let Some(app) = parse_event(&line)
            && !send(app)
        {
            return false;
        }
    }
    true
}

fn active_window(instance: &Path) -> io::Result<Option<String>> {
    let mut socket = UnixStream::connect(instance.join(".socket.sock"))?;
    socket.set_read_timeout(Some(TIMEOUT))?;
    socket.set_write_timeout(Some(TIMEOUT))?;
    socket.write_all(b"j/activewindow")?;
    let mut answer = Vec::new();
    socket.take(1 << 16).read_to_end(&mut answer)?;
    Ok(parse_window(&answer))
}

/// `activewindow>>CLASS,TITLE`. The outer `None` is some other event. The title ends here.
fn parse_event(line: &[u8]) -> Option<Option<String>> {
    let class = line.strip_prefix(b"activewindow>>")?.split(|b| *b == b',').next()?;
    Some(app(&String::from_utf8_lossy(class)))
}

/// The JSON of the window in focus, `{}` when there is none. The title ends here.
fn parse_window(json: &[u8]) -> Option<String> {
    app(serde_json::from_slice::<serde_json::Value>(json).ok()?.get("class")?.as_str()?)
}

/// A screensaver is a window like any other, but nobody is using it.
fn app(class: &str) -> Option<String> {
    let class = class.trim();
    (!class.is_empty() && !class.to_lowercase().contains("screensaver")).then(|| class.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        os::unix::net::UnixListener,
        sync::mpsc::{Receiver, channel},
    };

    const SECOND: Duration = Duration::from_secs(5);

    struct Instance {
        events: UnixListener,
        requests: UnixListener,
    }

    impl Instance {
        fn new(root: &Path, name: &str) -> Self {
            let dir = root.join(name);
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(&dir).unwrap();
            let bind = |f| UnixListener::bind(dir.join(f)).unwrap();
            let requests = bind(".socket.sock");
            Self { events: bind(".socket2.sock"), requests }
        }

        fn accept(&self, window: &str) -> UnixStream {
            let events = self.events.accept().unwrap().0;
            let mut request = self.requests.accept().unwrap().0;
            let mut asked = [0; 14];
            request.read_exact(&mut asked).unwrap();
            assert_eq!(&asked, b"j/activewindow");
            request.write_all(window.as_bytes()).unwrap();
            events
        }
    }

    fn next(changes: &Receiver<Change>) -> Option<String> {
        changes.recv_timeout(SECOND).unwrap().app
    }

    #[test]
    fn follows_the_focus_across_a_restart_of_the_compositor() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("hypr");
        let hyprland = Hyprland { instances: root.clone(), retry: Duration::from_millis(20) };
        let stop = Stop::new().unwrap();
        let (sender, changes) = channel();
        std::thread::scope(|s| {
            let watcher = s.spawn(|| watch(&hyprland, &sender, &stop));
            // Nothing there yet, not even the directory.
            assert!(changes.recv_timeout(Duration::from_millis(100)).is_err());

            drop(Instance::new(&root, "dead"));
            let first = Instance::new(&root, "first");
            let mut events = first.accept(r#"{"class":"kitty","title":"SECRET"}"#);
            assert_eq!(next(&changes).as_deref(), Some("kitty"));
            events.write_all(b"workspace>>2\nactivewindow>>firefox,SECRET, with, commas\nactivewin").unwrap();
            assert_eq!(next(&changes).as_deref(), Some("firefox"));
            events.write_all(b"dow>>,\n").unwrap();
            assert_eq!(next(&changes), None);
            drop((events, first));
            assert_eq!(next(&changes), None, "the compositor left");

            let second = Instance::new(&root, "second");
            let mut events = second.accept("{}");
            assert_eq!(next(&changes), None);
            // An unfinished line must not hold the stop.
            events.write_all(b"activewindow>>half").unwrap();
            std::thread::sleep(Duration::from_millis(50));
            stop.trigger();
            watcher.join().unwrap();
        });
    }

    #[test]
    fn titles_do_not_leave_the_parser() {
        let event = parse_event(b"activewindow>>kitty,SECRET");
        let window = parse_window(br#"{"class":"kitty","title":"SECRET","initialTitle":"SECRET"}"#);
        assert_eq!((event, window), (Some(Some("kitty".into())), Some("kitty".into())));
        assert_eq!(parse_event(b"activewindow>>,SECRET"), Some(None));
        assert_eq!(parse_event(b"windowtitlev2>>55d0,SECRET"), None);
        assert_eq!(parse_event(b"activewindowv2>>55d0"), None);
        assert_eq!(parse_window(b"{\"class\":\"kitty\",\"title\":\"SECR"), None);
    }

    #[test]
    fn a_screensaver_is_not_use() {
        assert_eq!(parse_event(b"activewindow>>Screensaver.term,x"), Some(None));
    }
}
