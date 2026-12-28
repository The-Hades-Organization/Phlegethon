use super::Change;
use std::collections::VecDeque;

/// Longer than this without a tick and the collector was not watching: a suspend, a freeze or a clock change.
const GAP: i64 = 60;
/// Sessions kept for when the database cannot be written.
const QUEUE: usize = 720;
const DAY: i64 = 86400;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Session {
    pub start: i64,
    pub end: i64,
    pub app: String,
}

/// Turns focus changes into sessions that never overlap and only cover time that was observed.
pub struct Tracker {
    open: Option<Session>,
    closed: VecDeque<Session>,
    /// End of the last session, here or already in the database.
    floor: i64,
    seen: i64,
}

impl Tracker {
    pub fn new(last_recorded_end: i64, now: i64) -> Self {
        Self { open: None, closed: VecDeque::new(), floor: last_recorded_end, seen: now }
    }

    pub fn change(&mut self, change: Change) {
        self.advance(change.ts);
        if self.open.as_ref().map(|s| &s.app) != change.app.as_ref() {
            self.close();
            self.open = change.app.map(|app| self.session(app, change.ts));
        }
    }

    /// The open session lasts at least until `ts`.
    pub fn advance(&mut self, ts: i64) {
        let watched = (0..=GAP).contains(&(ts - self.seen));
        self.seen = ts;
        if watched {
            if let Some(s) = &mut self.open {
                s.end = s.end.max(ts);
            }
        } else if let Some(app) = self.open.as_ref().map(|s| s.app.clone()) {
            self.close();
            self.open = Some(self.session(app, ts));
        }
    }

    fn session(&self, app: String, ts: i64) -> Session {
        // A recorded end far in the future comes from a wrong clock, and must not stop the recording.
        let start = if self.floor - ts < DAY { ts.max(self.floor) } else { ts };
        Session { start, end: start, app }
    }

    fn close(&mut self) {
        if let Some(s) = self.open.take().filter(|s| s.end > s.start) {
            self.floor = s.end;
            self.closed.push_back(s);
            if self.closed.len() > QUEUE {
                self.closed.pop_front();
            }
        }
    }

    /// What has to be written: the sessions that ended, and the open one up to now.
    pub fn pending(&self) -> impl Iterator<Item = &Session> {
        self.closed.iter().chain(self.open.as_ref().filter(|s| s.end > s.start))
    }

    pub fn written(&mut self) {
        self.closed.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn to(ts: i64, app: &str) -> Change {
        Change { ts, app: (!app.is_empty()).then(|| app.into()) }
    }

    fn sessions(t: &Tracker) -> Vec<(i64, i64, &str)> {
        t.pending().map(|s| (s.start, s.end, s.app.as_str())).collect()
    }

    #[test]
    fn the_same_app_stays_one_session_and_no_window_ends_it() {
        let mut t = Tracker::new(0, 1000);
        t.change(to(1000, "a"));
        t.advance(1005);
        t.change(to(1007, "a"));
        t.change(to(1010, "b"));
        t.change(to(1010, "c")); // passed by within a second
        t.advance(1015);
        t.change(to(1020, ""));
        t.advance(1030);
        assert_eq!(sessions(&t), [(1000, 1010, "a"), (1010, 1020, "c")]);
        t.written();
        assert_eq!(sessions(&t), []);
    }

    #[test]
    fn time_that_nobody_watched_does_not_count() {
        let mut t = Tracker::new(0, 1000);
        t.change(to(1000, "a"));
        t.advance(1010);
        t.advance(9000); // suspended
        t.advance(9005);
        assert_eq!(sessions(&t), [(1000, 1010, "a"), (9000, 9005, "a")]);
    }

    #[test]
    fn never_overlaps_what_is_recorded_nor_after_the_clock_goes_back() {
        let mut t = Tracker::new(1020, 1000);
        t.change(to(1000, "a"));
        t.advance(1015);
        assert_eq!(sessions(&t), []);
        t.advance(1040);
        assert_eq!(sessions(&t), [(1020, 1040, "a")]);
        t.advance(1030);
        t.advance(1035);
        t.advance(1050);
        assert_eq!(sessions(&t), [(1020, 1040, "a"), (1040, 1050, "a")]);

        let mut t = Tracker::new(1000 + 400 * DAY, 1000);
        t.change(to(1000, "a"));
        t.advance(1010);
        assert_eq!(sessions(&t), [(1000, 1010, "a")]);
    }
}
