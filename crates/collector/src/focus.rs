//! Which app is in focus, by window class. Window titles are dropped where they are read and go nowhere.
mod category;
mod hyprland;
mod tracker;

pub use category::category;
pub use hyprland::{Hyprland, watch};
pub use tracker::Tracker;

/// From `ts` on, `app` is in focus; `None` is no window, a screensaver, or a compositor that went away.
#[derive(Debug, PartialEq, Eq)]
pub struct Change {
    pub ts: i64,
    pub app: Option<String>,
}
