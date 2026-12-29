//! Outdoor temperature by the hour, from Open-Meteo, cached one file per day.
use crate::judge::{round, tenth};
use anyhow::Context;
use jiff::tz::TimeZone;
use phlegethon_core::{config::Location, time};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{
        Mutex, PoisonError,
        atomic::{AtomicUsize, Ordering},
    },
    time::{Duration, Instant},
};

const FORECAST: &str = "https://api.open-meteo.com/v1/forecast";
const ARCHIVE: &str = "https://archive-api.open-meteo.com/v1/archive";
/// An hour is settled when it was fetched this long after it began.
const SETTLED_S: i64 = 7200;
const RENEW_MS: f64 = 1_800_000.0;
/// Days load one after the other, so without a pause being offline would cost one timeout per day.
const RETRY: Duration = Duration::from_secs(60);

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reading {
    pub temp: f64,
    pub humidity: Option<f64>,
    pub feels_like: Option<f64>,
    pub source: String,
}

#[derive(Deserialize)]
struct Day {
    /// When it was fetched, in ms.
    fetched: f64,
    source: Option<String>,
    hourly: Hourly,
}

type Hours = Vec<Option<f64>>;

#[derive(Default, Deserialize)]
#[serde(default)]
struct Hourly {
    temperature_2m: Hours,
    relative_humidity_2m: Hours,
    apparent_temperature: Hours,
}

pub struct Weather {
    dir: PathBuf,
    /// Without a location there is no request to the network; what is on disk still counts.
    location: Option<Location>,
    tz: TimeZone,
    forecast: String,
    archive: String,
    /// Recent failures by date; the empty key stands for the network itself.
    failed: Mutex<HashMap<String, Instant>>,
    writes: AtomicUsize,
}

enum Failure {
    Network(anyhow::Error),
    Day(anyhow::Error),
}

impl Weather {
    pub fn new(dir: PathBuf, location: Option<Location>, tz: TimeZone) -> Self {
        Self {
            dir,
            location,
            tz,
            forecast: FORECAST.into(),
            archive: ARCHIVE.into(),
            failed: Mutex::default(),
            writes: AtomicUsize::new(0),
        }
    }

    #[cfg(test)]
    pub fn served_by(mut self, url: &str) -> Self {
        (self.forecast, self.archive) = (format!("{url}/forecast"), format!("{url}/archive"));
        self
    }

    /// Weather at each instant, and whether a later call would still answer the same.
    pub fn at(&self, instants: &[i64]) -> (Vec<Option<Reading>>, bool) {
        let mut loaded: HashMap<String, Option<Day>> = HashMap::new();
        let mut settled = true;
        let readings = instants
            .iter()
            .map(|&ts| {
                let local = time::format(ts, &self.tz);
                let date = local.get(..10)?;
                let day = loaded.entry(date.into()).or_insert_with(|| self.read(date));
                if self.stale(day.as_ref(), ts)
                    && let Some(new) = self.fetch(date, ts)
                {
                    *day = Some(new);
                }
                let reading = day.as_ref().and_then(|d| d.at(&local));
                settled &= self.location.is_none()
                    || (reading.is_some() && day.as_ref().is_some_and(|d| d.fetched >= settled_ms(ts)));
                reading
            })
            .collect();
        (readings, settled)
    }

    /// Fetches the days that are not on disk, a few at a time.
    pub fn prefetch(&self, days: &[(String, i64)]) {
        if self.location.is_none() {
            return;
        }
        let missing: Vec<_> = days.iter().filter(|(date, _)| !self.file(date).exists()).collect();
        let next = AtomicUsize::new(0);
        std::thread::scope(|s| {
            for _ in 0..missing.len().min(8) {
                s.spawn(|| {
                    while let Some((date, ts)) = missing.get(next.fetch_add(1, Ordering::Relaxed)) {
                        self.fetch(date, *ts);
                    }
                });
            }
        });
    }

    fn file(&self, date: &str) -> PathBuf {
        self.dir.join(format!("{date}.json"))
    }

    fn read(&self, date: &str) -> Option<Day> {
        serde_json::from_slice(&std::fs::read(self.file(date)).ok()?).ok()
    }

    fn stale(&self, day: Option<&Day>, ts: i64) -> bool {
        self.location.is_some()
            && day.is_none_or(|d| d.fetched < settled_ms(ts) && now_ms() as f64 - d.fetched > RENEW_MS)
    }

    fn fetch(&self, date: &str, ts: i64) -> Option<Day> {
        let location = self.location.as_ref()?;
        {
            let mut failed = self.failed.lock().unwrap_or_else(PoisonError::into_inner);
            failed.retain(|_, at| at.elapsed() < RETRY);
            if failed.contains_key(date) || failed.contains_key("") {
                return None;
            }
        }
        let (key, error) = match self.request(location, date, ts) {
            Ok(day) => return Some(day),
            Err(Failure::Network(e)) => ("", e),
            Err(Failure::Day(e)) => (date, e),
        };
        eprintln!("weather {date}: {error:#}");
        self.failed.lock().unwrap_or_else(PoisonError::into_inner).insert(key.into(), Instant::now());
        None
    }

    fn request(&self, location: &Location, date: &str, ts: i64) -> Result<Day, Failure> {
        // The forecast API only goes back about three months.
        let url = if time::now() - ts > 80 * 86400 { &self.archive } else { &self.forecast };
        let mut response = ureq::get(url)
            .config()
            .timeout_global(Some(Duration::from_secs(8)))
            .user_agent("phlegethon")
            .build()
            .query("latitude", location.latitude.to_string())
            .query("longitude", location.longitude.to_string())
            .query("hourly", "temperature_2m,relative_humidity_2m,apparent_temperature")
            .query("start_date", date)
            .query("end_date", date)
            .query("timezone", &location.timezone)
            .call()
            .map_err(|e| match e {
                ureq::Error::StatusCode(_) => Failure::Day(e.into()),
                e => Failure::Network(e.into()),
            })?;
        let body = response.body_mut().read_to_vec().map_err(|e| Failure::Network(e.into()))?;
        self.store(date, &body).map_err(Failure::Day)
    }

    fn store(&self, date: &str, body: &[u8]) -> anyhow::Result<Day> {
        let mut answer: serde_json::Value = serde_json::from_slice(body)?;
        let hourly = answer.get_mut("hourly").context("answer without hourly data")?.take();
        let text = serde_json::to_vec(&serde_json::json!({ "fetched": now_ms(), "hourly": hourly }))?;
        let day = serde_json::from_slice(&text)?;
        let saved = std::fs::create_dir_all(&self.dir).and_then(|()| {
            let n = self.writes.fetch_add(1, Ordering::Relaxed);
            let temporary = self.dir.join(format!("{date}.json.{}-{n}.tmp", std::process::id()));
            std::fs::write(&temporary, &text)?;
            std::fs::rename(&temporary, self.file(date))
        });
        // The page can still show it when the disk refuses the cache.
        if let Err(e) = saved {
            eprintln!("weather {date}: cache not saved: {e}");
        }
        Ok(day)
    }
}

impl Day {
    /// Interpolates between the full hours of `YYYY-MM-DD HH:MM:SS`.
    fn at(&self, local: &str) -> Option<Reading> {
        let hour: usize = local.get(11..13)?.parse().ok()?;
        let fraction = local.get(14..16)?.parse::<f64>().ok()? / 60.0;
        let value = |hours: &Hours| {
            let (a, b) = ((*hours.get(hour)?)?, (*hours.get(23.min(hour + 1))?)?);
            Some(tenth(a + (b - a) * fraction))
        };
        Some(Reading {
            temp: value(&self.hourly.temperature_2m)?,
            humidity: value(&self.hourly.relative_humidity_2m).map(round),
            feels_like: value(&self.hourly.apparent_temperature),
            source: self.source.clone().unwrap_or_else(|| "Open-Meteo".into()),
        })
    }
}

fn settled_ms(ts: i64) -> f64 {
    ((ts.div_euclid(3600) * 3600 + SETTLED_S) * 1000) as f64
}

fn now_ms() -> i64 {
    jiff::Timestamp::now().as_millisecond()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::{Read, Write},
        net::TcpListener,
        sync::Arc,
    };

    fn place() -> Location {
        Location { city: "Exemplo".into(), latitude: -1.5, longitude: 2.25, timezone: "America/Sao_Paulo".into() }
    }

    fn sao_paulo() -> TimeZone {
        TimeZone::get("America/Sao_Paulo").unwrap()
    }

    /// Answers every request with `status` and 24 h where each value is the hour. Keeps the requests it got.
    fn fake(status: &'static str) -> (String, Arc<Mutex<Vec<String>>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let requests = Arc::new(Mutex::new(Vec::new()));
        let kept = requests.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let mut stream = stream.unwrap();
                let mut request = [0; 4096];
                let n = stream.read(&mut request).unwrap();
                kept.lock().unwrap().push(String::from_utf8_lossy(&request[..n]).to_lowercase());
                let h: Vec<i32> = (0..24).collect();
                let hourly =
                    serde_json::json!({ "temperature_2m": h, "relative_humidity_2m": h, "apparent_temperature": h });
                let body = serde_json::json!({ "hourly": hourly }).to_string();
                let length = body.len();
                write!(stream, "HTTP/1.1 {status}\r\nContent-Length: {length}\r\nConnection: close\r\n\r\n{body}")
                    .unwrap();
            }
        });
        (url, requests)
    }

    #[test]
    fn fetches_once_interpolates_and_sends_only_the_place() {
        let dir = tempfile::tempdir().unwrap();
        let (url, requests) = fake("200 OK");
        let w = Weather::new(dir.path().join("weather"), Some(place()), sao_paulo()).served_by(&url);
        let ts = time::parse("2026-01-10 10:30:00", &sao_paulo()).unwrap();
        for _ in 0..2 {
            let (got, settled) = w.at(&[ts, ts + 1800]);
            let first = got[0].clone().unwrap();
            assert_eq!((first.temp, first.humidity, first.feels_like), (10.5, Some(11.0), Some(10.5)));
            assert_eq!(first.source, "Open-Meteo");
            assert_eq!(got[1].as_ref().unwrap().temp, 11.0);
            assert!(settled);
        }
        let requests = requests.lock().unwrap();
        assert_eq!(requests.len(), 1);
        assert!(requests[0].starts_with("get /archive?latitude=-1.5&longitude=2.25&"), "{}", requests[0]);
        assert!(requests[0].replace("%2f", "/").contains("timezone=america/sao_paulo"));
        assert!(requests[0].contains("user-agent: phlegethon\r\n"));
    }

    #[test]
    fn a_failure_waits_before_the_next_try() {
        let dir = tempfile::tempdir().unwrap();
        let (url, requests) = fake("500 Oops");
        let w = Weather::new(dir.path().into(), Some(place()), sao_paulo()).served_by(&url);
        let now = time::now();
        for _ in 0..3 {
            assert_eq!(w.at(&[now, now]), (vec![None, None], false));
        }
        assert_eq!(requests.lock().unwrap().len(), 1);
    }

    #[test]
    fn a_forecast_is_renewed_only_when_old_and_early() {
        let dir = tempfile::tempdir().unwrap();
        let (url, requests) = fake("200 OK");
        let w = Weather::new(dir.path().into(), Some(place()), sao_paulo()).served_by(&url);
        let ts = time::now() - 86400;
        let date = time::format(ts, &sao_paulo())[..10].to_string();
        let write = |fetched: i64| {
            let text = serde_json::json!({ "fetched": fetched, "hourly": { "temperature_2m": vec![50; 24] } });
            std::fs::write(dir.path().join(format!("{date}.json")), text.to_string()).unwrap();
        };
        write((ts + 3 * 3600) * 1000);
        let (got, settled) = w.at(&[ts]);
        assert_eq!((got[0].as_ref().unwrap().temp, got[0].as_ref().unwrap().humidity), (50.0, None));
        assert!(settled);
        assert_eq!(requests.lock().unwrap().len(), 0);
        write((ts - 3600) * 1000);
        assert!(w.at(&[ts]).0[0].as_ref().unwrap().temp < 50.0);
        assert_eq!(requests.lock().unwrap().len(), 1);
    }

    #[test]
    fn without_a_location_only_the_disk_counts() {
        let dir = tempfile::tempdir().unwrap();
        let (url, requests) = fake("200 OK");
        let w = Weather::new(dir.path().into(), None, sao_paulo()).served_by(&url);
        let ts = time::parse("2026-01-10 23:30:00", &sao_paulo()).unwrap();
        assert_eq!(w.at(&[ts]).0, [None]);
        w.prefetch(&[("2026-01-10".into(), ts)]);
        assert_eq!(requests.lock().unwrap().len(), 0);
        let hourly = serde_json::json!({ "temperature_2m": vec![20; 24] });
        let text = serde_json::json!({ "fetched": 0, "source": "simulated", "hourly": hourly });
        std::fs::write(dir.path().join("2026-01-10.json"), text.to_string()).unwrap();
        let got = w.at(&[ts]).0[0].clone().unwrap();
        assert_eq!((got.temp, got.source.as_str()), (20.0, "simulated"));
    }
}
