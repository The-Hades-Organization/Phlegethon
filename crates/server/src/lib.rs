//! Local API and panel. Listens on 127.0.0.1 only; answers the contract in `ui/src/lib/types.ts`.
mod assets;
mod days;
mod http;
mod judge;
mod launcher;
mod power;
mod runs;
mod weather;

pub use http::router;
pub use launcher::{Launcher, Systemd};

use anyhow::Context;
use jiff::tz::TimeZone;
use phlegethon_core::{
    config::{Config, Limits},
    paths::DataDir,
};
use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
};
use weather::Weather;

#[derive(Clone, Copy, Debug)]
pub struct Options {
    pub port: u16,
    /// Whether this session of the panel may start and stop the load test.
    pub allow_test: bool,
}

/// One data root and its weather. Real and simulated data are two separate ones.
pub(crate) struct Source {
    pub data: DataDir,
    pub weather: Weather,
    pub tz: TimeZone,
    pub simulated: bool,
    /// Closed days, already serialized. The simulated week can be regenerated at any time, so it has none.
    pub closed: Option<Mutex<days::Closed>>,
}

/// Everything the routes need. Built once per process.
pub struct App {
    pub(crate) real: Source,
    pub(crate) demo: Source,
    pub(crate) place: Option<runs::Place>,
    /// Cut-offs of the load test on this machine.
    pub(crate) limits: Limits,
    pub(crate) allow_test: bool,
    pub(crate) launcher: Box<dyn Launcher>,
    /// Two clicks must not start two tests while systemd is still answering the first.
    pub(crate) starting: Mutex<()>,
    /// `/sys`, except in tests.
    pub(crate) sys: PathBuf,
}

impl App {
    pub fn new(
        data: &DataDir,
        config: &Config,
        allow_test: bool,
        launcher: Box<dyn Launcher>,
    ) -> anyhow::Result<Arc<Self>> {
        let tz = match &config.location {
            Some(l) => TimeZone::get(&l.timezone).with_context(|| format!("unknown timezone {:?}", l.timezone))?,
            None => TimeZone::system(),
        };
        let source = |data: DataDir, location, closed: Option<_>| Source {
            simulated: closed.is_none(),
            weather: Weather::new(data.weather(), location, tz.clone()),
            data,
            tz: tz.clone(),
            closed,
        };
        Ok(Arc::new(Self {
            real: source(data.clone(), config.location.clone(), Some(Mutex::default())),
            demo: source(data.demo(), None, None),
            place: config.location.as_ref().map(runs::Place::from),
            limits: config.limits.effective(),
            allow_test,
            launcher,
            starting: Mutex::new(()),
            sys: "/sys".into(),
        }))
    }
}

/// Serves until the process is stopped.
pub fn run(data: &DataDir, config: &Config, options: Options) -> anyhow::Result<()> {
    let app = App::new(data, config, options.allow_test, Box::new(Systemd::from_env()?))?;
    // One thread for the network; files, SQLite and the weather request go to a small blocking pool.
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .max_blocking_threads(4)
        .thread_keep_alive(std::time::Duration::from_secs(5))
        .build()?;
    runtime.block_on(async move {
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", options.port))
            .await
            .with_context(|| format!("cannot listen on 127.0.0.1:{}", options.port))?;
        println!("http://{}", listener.local_addr()?);
        axum::serve(listener, router(app)).await?;
        Ok(())
    })
}
