//! Local wall-clock time, as the logs, the API and the day boundaries use it.
use jiff::{Timestamp, ToSpan, civil, tz::TimeZone};

const FORMAT: &str = "%Y-%m-%d %H:%M:%S";

pub fn now() -> i64 {
    Timestamp::now().as_second()
}

/// `YYYY-MM-DD HH:MM:SS` in `tz`.
pub fn format(ts: i64, tz: &TimeZone) -> String {
    let t = Timestamp::from_second(ts).unwrap_or(Timestamp::UNIX_EPOCH);
    t.to_zoned_datetime(tz.clone()).strftime(FORMAT).to_string()
}

pub fn parse(text: &str, tz: &TimeZone) -> Option<i64> {
    let t = civil::DateTime::strptime(FORMAT, text).ok()?;
    Some(t.to_zoned_datetime(tz.clone()).ok()?.timestamp().as_second())
}

/// First second of `YYYY-MM-DD` and of the day after it. A day with a clock change is not 86400 s long.
pub fn day_bounds(date: &str, tz: &TimeZone) -> Option<(i64, i64)> {
    let day: civil::Date = date.parse().ok()?;
    let start = |d: civil::Date| Some(d.to_zoned_datetime(tz.clone()).ok()?.timestamp().as_second());
    Some((start(day)?, start(day.checked_add(1.day()).ok()?)?))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trip_and_day_bounds() {
        let tz = TimeZone::get("America/Sao_Paulo").unwrap();
        let ts = parse("2026-12-28 09:18:38", &tz).unwrap();
        assert_eq!(format(ts, &tz), "2026-12-28 09:18:38");
        let (a, z) = day_bounds("2026-12-28", &tz).unwrap();
        assert_eq!((format(a, &tz).as_str(), z - a), ("2026-12-28 00:00:00", 86400));
        assert!(parse("not a date", &tz).is_none());
    }
}
