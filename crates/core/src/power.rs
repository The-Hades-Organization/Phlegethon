//! What feeds the machine: the same app draws and heats less on battery, so each reading says which one it was.
use serde::Serialize;

/// What was read. A source that could not be read is `None` around it, and never one of these.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum PowerSource {
    /// The machine has no battery of its own, such as a desktop.
    #[serde(rename = "none")]
    NotApplicable,
    Ac,
    Battery,
}

impl PowerSource {
    const ALL: [Self; 3] = [Self::NotApplicable, Self::Ac, Self::Battery];
    /// Only in `minute.power_source`: more than one source in the same minute.
    pub const CHANGED: i64 = 3;

    /// The value in `power_source`. Above 0, the machine has a battery.
    pub fn code(self) -> i64 {
        match self {
            Self::NotApplicable => 0,
            Self::Ac => 1,
            Self::Battery => 2,
        }
    }

    pub fn from_code(code: i64) -> Option<Self> {
        Self::ALL.into_iter().find(|s| s.code() == code)
    }

    /// The word in the log of a load test.
    pub fn word(self) -> &'static str {
        match self {
            Self::NotApplicable => "none",
            Self::Ac => "ac",
            Self::Battery => "battery",
        }
    }

    pub fn from_word(word: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|s| s.word() == word)
    }
}
