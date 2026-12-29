use super::*;
use crate::{Launcher, weather::Weather};
use axum::body::{Body, to_bytes};
use phlegethon_core::{
    config::{Config, Limits, Location},
    db::open_writer,
    legacy,
    paths::DataDir,
    testlog,
};
use std::{
    fs::File,
    path::Path,
    sync::{
        Mutex,
        atomic::{AtomicBool, Ordering},
    },
};
use tower::ServiceExt;

#[derive(Default)]
struct Fake {
    active: AtomicBool,
    calls: Mutex<Vec<&'static str>>,
}

struct Shared(Arc<Fake>);

impl Launcher for Shared {
    fn active(&self) -> bool {
        self.0.active.load(Ordering::SeqCst)
    }
    fn start(&self) -> Result<(), String> {
        self.0.calls.lock().unwrap().push("start");
        self.0.active.store(true, Ordering::SeqCst);
        Ok(())
    }
    fn stop(&self) -> Result<(), String> {
        self.0.calls.lock().unwrap().push("stop");
        self.0.active.store(false, Ordering::SeqCst);
        Ok(())
    }
}

pub(crate) struct Fixture {
    pub app: Arc<App>,
    launcher: Arc<Fake>,
    _dir: tempfile::TempDir,
}

/// Empty data. With a place, the weather address refuses connections: no test reaches the network.
pub(crate) fn fixture(place: bool) -> Fixture {
    with(place, true)
}

fn with(place: bool, allow_test: bool) -> Fixture {
    let dir = tempfile::tempdir().unwrap();
    let data = DataDir::new(dir.path());
    let location =
        Location { city: "Exemplo".into(), latitude: -1.5, longitude: 2.25, timezone: "America/Sao_Paulo".into() };
    let config = Config { location: place.then_some(location), ..Config::default() };
    let launcher = Arc::new(Fake::default());
    let mut app = App::new(&data, &config, allow_test, Box::new(Shared(launcher.clone()))).unwrap();
    let real = &mut Arc::get_mut(&mut app).unwrap().real;
    real.weather = Weather::new(data.weather(), config.location, real.tz.clone()).served_by("http://127.0.0.1:9");
    Fixture { app, launcher, _dir: dir }
}

impl Fixture {
    async fn send(&self, method: &str, path: &str, headers: &[(&str, &str)]) -> (StatusCode, String, HeaderMap) {
        let mut request = Request::builder().method(method).uri(path);
        for (name, value) in headers {
            request = request.header(*name, *value);
        }
        let response = router(self.app.clone()).oneshot(request.body(Body::empty()).unwrap()).await.unwrap();
        let (parts, body) = response.into_parts();
        let body = to_bytes(body, usize::MAX).await.unwrap();
        (parts.status, String::from_utf8_lossy(&body).into(), parts.headers)
    }

    async fn get(&self, path: &str) -> (StatusCode, String) {
        let (status, body, _) = self.send("GET", path, &[("host", "127.0.0.1:8766")]).await;
        (status, body)
    }

    async fn json(&self, path: &str) -> serde_json::Value {
        let (status, body) = self.get(path).await;
        assert_eq!(status, StatusCode::OK, "{path}: {body}");
        serde_json::from_str(&body).unwrap()
    }

    fn calls(&self) -> Vec<&'static str> {
        self.launcher.calls.lock().unwrap().clone()
    }
}

fn write_log(data: &DataDir, id: &str, cpu: i32) {
    std::fs::create_dir_all(data.logs()).unwrap();
    let mut text = format!("{}\n", testlog::HEADER);
    for i in 0..20 {
        text += &format!("2026-03-10 10:00:{i:02},cpu,{cpu},40,50,12.5,8,Not Active,30\n");
    }
    std::fs::write(data.logs().join(testlog::file_name(id)), text + "# DONE | picos\n").unwrap();
}

const PANEL: [(&str, &str); 3] = [("host", "localhost:8766"), ("x-panel", "1"), ("origin", "http://localhost:8766")];

#[tokio::test]
async fn only_local_hosts_are_answered() {
    let f = fixture(false);
    for host in ["localhost", "localhost:8766", "127.0.0.1", "127.0.0.1:1"] {
        assert_eq!(f.send("GET", "/api/test", &[("host", host)]).await.0, StatusCode::OK, "{host}");
    }
    for host in [
        "evil.example",
        "localhost.evil.example",
        "127.0.0.1.evil.example:8766",
        "localhost:80a",
        "localhost:",
        "[::1]",
        "",
    ] {
        for path in ["/", "/api/test", "/api/days"] {
            let (status, body, _) = f.send("GET", path, &[("host", host)]).await;
            assert_eq!((status, body.as_str()), (StatusCode::FORBIDDEN, "host recusado"), "{host} {path}");
        }
    }
    assert_eq!(f.send("GET", "/", &[]).await.0, StatusCode::FORBIDDEN);
    let two = [("host", "localhost"), ("host", "evil.example")];
    assert_eq!(f.send("GET", "/", &two).await.0, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn starting_and_stopping_need_every_condition() {
    let f = fixture(false);
    let [host, panel, origin] = PANEL;
    for route in ["/api/test/start", "/api/test/stop"] {
        let demo = format!("{route}?demo=1");
        for (why, method, path, headers) in [
            ("not a POST", "GET", route, vec![host, panel, origin]),
            ("not a POST", "PUT", route, vec![host, panel, origin]),
            ("no X-Panel", "POST", route, vec![host, origin]),
            ("wrong X-Panel", "POST", route, vec![host, ("x-panel", "0"), origin]),
            ("other site", "POST", route, vec![host, panel, ("origin", "http://evil.example")]),
            ("other port", "POST", route, vec![host, panel, ("origin", "http://localhost:3000")]),
            ("other scheme", "POST", route, vec![host, panel, ("origin", "https://localhost:8766")]),
            ("opaque origin", "POST", route, vec![host, panel, ("origin", "null")]),
            ("simulated data", "POST", demo.as_str(), PANEL.to_vec()),
        ] {
            let (status, body, _) = f.send(method, path, &headers).await;
            assert_eq!((status, body.as_str()), (StatusCode::FORBIDDEN, "pedido recusado"), "{why}: {route}");
        }
    }
    let locked = with(false, false);
    for route in ["/api/test/start", "/api/test/stop"] {
        let (status, body, _) = locked.send("POST", route, &PANEL).await;
        assert_eq!((status, body.as_str()), (StatusCode::FORBIDDEN, "Teste desativado nesta sessão do painel."));
    }
    assert!(f.calls().is_empty() && locked.calls().is_empty());
    let state = locked.json("/api/test").await;
    assert_eq!(state["allowed"], false);
    assert!(state["reason"].is_string());
}

#[tokio::test]
async fn one_test_at_a_time() {
    let f = fixture(false);
    let post = async |route: &str| {
        let (status, body, _) = f.send("POST", route, &PANEL).await;
        (status.as_u16(), body)
    };
    assert_eq!(post("/api/test/stop").await, (409, "Nenhum teste em andamento.".into()));
    assert_eq!(post("/api/test/start").await, (200, "{\"ok\":true}".into()));
    assert_eq!(f.json("/api/test").await["running"], true);
    assert_eq!(post("/api/test/start").await, (409, "Já existe um teste em andamento.".into()));
    assert_eq!(post("/api/test/stop").await, (200, "{\"ok\":true}".into()));
    assert_eq!(f.calls(), ["start", "stop"]);

    // Started from a terminal: only the lock tells.
    let lock = File::create(f.app.real.data.test_lock()).unwrap();
    lock.lock().unwrap();
    write_log(&f.app.real.data, "20260310-100000", 70);
    let state = f.json("/api/test").await;
    assert_eq!(
        (&state["running"], &state["id"], &state["phase"]),
        (&true.into(), &"20260310-100000".into(), &"cpu".into())
    );
    assert_eq!(post("/api/test/start").await.0, 409);
    assert!(post("/api/test/stop").await.1.contains("terminal"));
    assert_eq!(f.calls(), ["start", "stop"]);
}

#[tokio::test]
async fn an_open_game_is_reported() {
    let f = fixture(false);
    assert_eq!(f.json("/api/test").await["openGame"], serde_json::Value::Null);
    let db = open_writer(&f.app.real.data.database()).unwrap();
    let now = time::now();
    db.execute(
        "insert into open_app values(?,?,'Old Game'),(?,?,'Some Game')",
        [now - 900, now - 600, now - 90, now - 5],
    )
    .unwrap();
    assert_eq!(f.json("/api/test").await["openGame"], "Some Game");
}

#[tokio::test]
async fn simulated_and_real_data_do_not_mix() {
    let f = fixture(false);
    write_log(&f.app.real.data, "20260310-100000", 70);
    write_log(&f.app.demo.data, "20260311-100000", 60);
    std::fs::create_dir_all(f.app.demo.data.weather()).unwrap();
    let hourly = serde_json::json!({ "temperature_2m": vec![21; 24] });
    let weather = serde_json::json!({ "fetched": 0, "source": "simulated", "hourly": hourly }).to_string();
    std::fs::write(f.app.demo.data.weather().join("2026-03-10.json"), weather).unwrap();

    let (real, demo) = (f.json("/api/runs").await, f.json("/api/runs?demo=1").await);
    assert_eq!((real["runs"].as_array().unwrap().len(), &real["runs"][0]["id"]), (1, &"20260310-100000".into()));
    assert_eq!((demo["runs"].as_array().unwrap().len(), &demo["runs"][0]["id"]), (1, &"20260311-100000".into()));
    assert_eq!(real["runs"][0]["weather"], serde_json::Value::Null);
    assert_eq!(demo["runs"][0]["weather"]["source"], "simulated");
    assert_eq!((&real["place"], &real["weatherNow"]), (&serde_json::Value::Null, &serde_json::Value::Null));
    assert_eq!(f.get("/api/run?id=20260310-100000&demo=1").await.0, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn the_limits_are_the_ones_of_this_machine() {
    let mut f = fixture(false);
    Arc::get_mut(&mut f.app).unwrap().limits = Limits { cpu_c: 85, gpu_c: 80, ssd_c: 70 };
    let limits = async |path: &str| f.json(path).await["limits"].clone();
    assert_eq!(limits("/api/runs").await, serde_json::json!({ "cpu": 85, "gpu": 80, "ssd": 70 }));
    // The simulated tests ran under the default limits.
    assert_eq!(limits("/api/runs?demo=1").await, serde_json::json!({ "cpu": 90, "gpu": 90, "ssd": 80 }));
}

#[tokio::test]
async fn the_panel_knows_when_the_machine_is_on_battery() {
    let mut f = fixture(false);
    let sys = tempfile::tempdir().unwrap();
    Arc::get_mut(&mut f.app).unwrap().sys = sys.path().into();
    let power = async || f.json("/api/test").await["power"].clone();
    assert_eq!(power().await, serde_json::Value::Null);
    let supplies = sys.path().join("class/power_supply");
    std::fs::create_dir_all(&supplies).unwrap();
    assert_eq!(power().await, "none");
    std::fs::create_dir(supplies.join("BAT0")).unwrap();
    for (file, text) in [("type", "Battery"), ("status", "Discharging")] {
        std::fs::write(supplies.join("BAT0").join(file), text).unwrap();
    }
    assert_eq!(power().await, "battery");
}

#[tokio::test]
async fn ids_and_dates_cannot_reach_other_files() {
    let f = fixture(false);
    write_log(&f.app.real.data, "20260310-100000", 70);
    std::fs::write(f.app.real.data.root().join("log-20260310-100001.csv"), "2026-03-10 10:00:00,cpu,1,1,1,1,1,x\n")
        .unwrap();
    assert!(Path::new(&f.app.real.data.logs()).is_dir());
    for id in
        ["", "x", "..%2Flog-20260310-100001", "../log-20260310-100001", "20260310-100001", "%00", "20260310-100000%00"]
    {
        assert_eq!(f.get(&format!("/api/run?id={id}")).await.0, StatusCode::NOT_FOUND, "{id}");
        let pair = format!("/api/compare?from=20260310-100000&to={id}");
        assert_eq!(f.get(&pair).await.0, StatusCode::NOT_FOUND, "{id}");
        assert_eq!(f.get(&format!("/api/day?date={id}")).await.0, StatusCode::NOT_FOUND, "{id}");
    }
    assert_eq!(f.json("/api/run?id=20260310-100000").await["summary"]["status"], "done");
}

#[tokio::test]
async fn empty_data_and_unknown_routes() {
    let f = fixture(true);
    assert_eq!(f.json("/api/days").await, serde_json::json!([]));
    assert_eq!(f.json("/api/now").await, serde_json::json!([]));
    let runs = f.json("/api/runs").await;
    assert_eq!((&runs["place"]["city"], &runs["runs"]), (&"Exemplo".into(), &serde_json::json!([])));
    assert_eq!(runs["phases"][5], serde_json::json!(["cpu+gpu", 600]));
    assert_eq!(f.get("/api/nothing").await, (StatusCode::NOT_FOUND, "rota inexistente".into()));
    write_log(&f.app.real.data, "20260310-100000", 70);
    std::fs::write(f.app.real.data.logs().join("log-20260310-110000.csv"), testlog::HEADER).unwrap();
    assert_eq!(f.json("/api/run?id=20260310-110000").await["summary"], serde_json::Value::Null);
    let pair = "/api/compare?from=20260310-100000&to=20260310-110000";
    assert_eq!(f.get(pair).await, (StatusCode::UNPROCESSABLE_ENTITY, "rodada vazia".into()));
}

#[tokio::test]
async fn every_answer_carries_the_security_headers() {
    let f = fixture(false);
    for (path, host) in
        [("/", "localhost"), ("/api/test", "localhost"), ("/api/nothing", "localhost"), ("/", "evil.example")]
    {
        let (_, _, headers) = f.send("GET", path, &[("host", host)]).await;
        assert_eq!(headers[header::X_CONTENT_TYPE_OPTIONS], "nosniff", "{path}");
        let csp = headers[header::CONTENT_SECURITY_POLICY].to_str().unwrap();
        assert!(csp.starts_with("default-src 'self'; ") && !csp.contains("script-src"), "{path}");
        assert!(!headers.contains_key(header::ACCESS_CONTROL_ALLOW_ORIGIN));
    }
}

#[tokio::test]
async fn an_old_log_answers_like_a_new_one() {
    let f = fixture(false);
    let data = &f.app.real.data;
    std::fs::create_dir_all(data.logs()).unwrap();
    let logs = [
        ("20260110-100000", include_str!("../../../core/src/legacy/old.log")),
        ("20260110-100001", include_str!("../../../core/src/legacy/new.log")),
    ];
    for (id, text) in logs {
        std::fs::write(data.logs().join(testlog::file_name(id)), text).unwrap();
    }
    let [old, new] = logs.map(|(id, _)| id);
    let detail = async |id: &str| {
        let mut run = f.json(&format!("/api/run?id={id}")).await;
        run["age"].take();
        run["summary"]["id"].take();
        run
    };
    let answer = detail(old).await;
    assert_eq!(answer, detail(new).await);
    assert_eq!((&answer["summary"]["status"], &answer["samples"][0]["phase"]), (&"done".into(), &"idle".into()));
    assert_eq!(answer["ending"], "DONE | picos: CPU 73C, GPU 59C 20W");
    assert_eq!(answer["summary"]["skipped"][0]["phase"], "ram");
    assert_eq!(answer["summary"]["phases"][5]["load"], "arquivo de 2,0 GB, até 16,0 GB gravados");
    let both = f.json(&format!("/api/compare?from={old}&to={new}")).await;
    assert_eq!(both["phases"].as_array().unwrap().len(), 2);
    assert!(both["phases"][0]["items"].as_array().unwrap().iter().all(|i| i["raw"] == 0.0));
}

#[tokio::test]
async fn a_history_waiting_for_the_migration_is_not_shown_as_empty() {
    let f = fixture(false);
    let data = &f.app.real.data;
    // Any file is enough: the panel never opens it.
    std::fs::write(legacy::database(data), "").unwrap();
    for path in ["/api/days", "/api/day?date=2026-03-10", "/api/now", "/api/runs"] {
        let (status, body) = f.get(path).await;
        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE, "{path}");
        assert!(body.starts_with("O histórico está sendo convertido"), "{body}");
    }
    assert_eq!(f.json("/api/days?demo=1").await, serde_json::json!([]));
    assert_eq!(f.json("/api/test").await["openGame"], serde_json::Value::Null);
    let db = open_writer(&data.database()).unwrap();
    assert_eq!(f.json("/api/days").await, serde_json::json!([]));
    // The names are the current ones, but the schema is not.
    db.execute_batch("pragma user_version=0").unwrap();
    let (status, body) = f.get("/api/days").await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert!(body.starts_with("O histórico está sendo convertido"), "{body}");
    // Nobody converts the simulated week: it is generated again.
    std::fs::create_dir_all(f.app.demo.data.root()).unwrap();
    std::fs::copy(data.database(), f.app.demo.data.database()).unwrap();
    open_writer(&f.app.demo.data.database()).unwrap().execute_batch("pragma user_version=0").unwrap();
    let (status, body) = f.get("/api/days?demo=1").await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert!(body.contains("phlegethon demo"), "{body}");
}
