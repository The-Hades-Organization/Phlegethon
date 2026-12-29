//! Made-up outdoor temperatures in the format of the weather cache, marked as simulated.
use super::timestamp;
use jiff::{Timestamp, tz::TimeZone};
use serde_json::json;
use std::{fs, path::Path};

const FIRST_DAY: i8 = 22;
/// Lowest and highest temperature of each day, in °C.
const DAYS: [(f64, f64); 7] =
    [(21.4, 32.6), (20.8, 29.7), (21.9, 33.4), (22.3, 31.2), (20.1, 27.8), (21.0, 31.9), (22.6, 34.1)];
const COLDEST: f64 = 5.0;
const HOTTEST: f64 = 15.0;

fn of_hour(day: i8, hour: f64) -> f64 {
    let (low, high) = DAYS[usize::from((day - FIRST_DAY).clamp(0, 6).unsigned_abs())];
    let rise = HOTTEST - COLDEST;
    // Heats up in 10 h and cools down in 14: half a cosine for each side.
    let phase = if (COLDEST..HOTTEST).contains(&hour) {
        (hour - COLDEST) / rise
    } else {
        1.0 - (hour - HOTTEST).rem_euclid(24.0) / (24.0 - rise)
    };
    low + (high - low) * (1.0 - (std::f64::consts::PI * phase).cos()) / 2.0
}

fn tenth(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
}

/// Outdoor temperature at `ts`, between the hourly values like the panel reads them.
pub fn air(ts: i64, tz: &TimeZone) -> f64 {
    let t = Timestamp::from_second(ts).unwrap_or(Timestamp::UNIX_EPOCH).to_zoned_datetime(tz.clone());
    let at = |hour: i8| tenth(of_hour(t.day(), f64::from(hour)));
    let (a, b) = (at(t.hour()), at((t.hour() + 1).min(23)));
    a + (b - a) * f64::from(t.minute()) / 60.0
}

pub fn write(dir: &Path, tz: &TimeZone) -> anyhow::Result<()> {
    for day in FIRST_DAY..FIRST_DAY + DAYS.len() as i8 {
        let (mut time, mut temperature, mut humidity, mut apparent) = (vec![], vec![], vec![], vec![]);
        for hour in 0..24 {
            let t = of_hour(day, f64::from(hour));
            let rh = (150.0 - 3.4 * t).clamp(25.0, 95.0).round();
            // Australian apparent temperature, in the shade and with a light breeze of 1 m/s.
            let vapour = rh / 100.0 * 6.105 * (17.27 * t / (237.7 + t)).exp();
            time.push(format!("2026-12-{day}T{hour:02}:00"));
            temperature.push(tenth(t));
            humidity.push(rh as i64);
            apparent.push(tenth(t + 0.33 * vapour - 0.7 - 4.0));
        }
        // Two hours after the day ends, so no reader takes it for a forecast that has to be fetched again.
        let obtained = (timestamp(day, 23, 0, 0, tz)? + 3 * 3600) * 1000;
        let file = json!({
            "fetched": obtained,
            "source": "simulated",
            "hourly": {
                "time": time,
                "temperature_2m": temperature,
                "relative_humidity_2m": humidity,
                "apparent_temperature": apparent,
            },
        });
        fs::write(dir.join(format!("2026-12-{day}.json")), file.to_string())?;
    }
    Ok(())
}
