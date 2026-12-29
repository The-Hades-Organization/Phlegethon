//! Routes and who may call them.
use crate::{App, Source, assets, days, runs};
use axum::{
    Router,
    extract::{Query, Request, State},
    http::{HeaderMap, HeaderName, HeaderValue, Method, StatusCode, Uri, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::any,
};
use phlegethon_core::{config::Limits, lock, power::PowerSource, time};
use serde::Serialize;
use std::sync::Arc;

/// React sets styles from JavaScript, but the charts and the scroll area also insert `<style>` elements.
/// The WebGL backgrounds compile shaders, which no directive restricts, and nothing uses workers.
const CSP: &str = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; \
                   worker-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const HEADERS: [(HeaderName, &str); 4] = [
    (header::CONTENT_SECURITY_POLICY, CSP),
    (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
    (header::REFERRER_POLICY, "no-referrer"),
    (HeaderName::from_static("cross-origin-resource-policy"), "same-origin"),
];

type Answer = anyhow::Result<Response>;

pub fn router(app: Arc<App>) -> Router {
    Router::new()
        .route("/api/test", read(test_state))
        .route("/api/test/start", change(start_test))
        .route("/api/test/stop", change(stop_test))
        .route("/api/runs", read(run_list))
        .route("/api/run", read(run_detail))
        .route("/api/compare", read(run_comparison))
        .route("/api/days", read(day_list))
        .route("/api/day", read(day_detail))
        .route("/api/compare-days", read(day_comparison))
        .route("/api/now", read(latest))
        .fallback(fallback)
        .layer(middleware::from_fn(guard))
        .with_state(app)
}

async fn fallback(uri: Uri) -> Response {
    if uri.path().starts_with("/api/") {
        refuse(StatusCode::NOT_FOUND, "rota inexistente")
    } else {
        assets::serve(uri.path())
    }
}

/// The first value of each parameter counts.
struct Parameters(Vec<(String, String)>);

impl Parameters {
    fn of(uri: &Uri) -> Self {
        Self(Query::try_from_uri(uri).map(|Query(list)| list).unwrap_or_default())
    }
    fn get(&self, name: &str) -> &str {
        self.0.iter().find(|(key, _)| key == name).map_or("", |(_, value)| value)
    }
    /// `?demo=1` answers everything from the simulated data.
    fn demo(&self) -> bool {
        self.get("demo") == "1"
    }
}

async fn blocking(work: impl FnOnce() -> Answer + Send + 'static) -> Response {
    let error = match tokio::task::spawn_blocking(work).await {
        Ok(Ok(response)) => return response,
        Ok(Err(e)) => e,
        Err(e) => e.into(),
    };
    if let Some(migrating) = error.downcast_ref::<days::Migrating>() {
        return refuse(StatusCode::SERVICE_UNAVAILABLE, &migrating.to_string());
    }
    eprintln!("internal error: {error:#}");
    refuse(StatusCode::INTERNAL_SERVER_ERROR, "erro interno")
}

fn read(handler: fn(&App, &Source, &Parameters) -> Answer) -> axum::routing::MethodRouter<Arc<App>> {
    any(async move |State(app): State<Arc<App>>, uri: Uri| {
        let parameters = Parameters::of(&uri);
        blocking(move || handler(&app, if parameters.demo() { &app.demo } else { &app.real }, &parameters)).await
    })
}

/// Starting and stopping the test: only from the panel itself, and never while it shows simulated data.
fn change(handler: fn(&App) -> Answer) -> axum::routing::MethodRouter<Arc<App>> {
    any(async move |State(app): State<Arc<App>>, method: Method, uri: Uri, headers: HeaderMap| {
        if method != Method::POST || !from_panel(&headers) || Parameters::of(&uri).demo() {
            return refuse(StatusCode::FORBIDDEN, "pedido recusado");
        }
        if !app.allow_test {
            return refuse(StatusCode::FORBIDDEN, "Teste desativado nesta sessão do painel.");
        }
        blocking(move || handler(&app)).await
    })
}

fn refuse(status: StatusCode, reason: &str) -> Response {
    (status, reason.to_string()).into_response()
}

fn json(value: &impl Serialize) -> Answer {
    Ok(json_text(serde_json::to_string(value)?))
}

fn json_text(text: String) -> Response {
    let headers = [(header::CONTENT_TYPE, "application/json;charset=utf-8"), (header::CACHE_CONTROL, "no-store")];
    (headers, text).into_response()
}

/// Another site can point its own name at 127.0.0.1 (DNS rebinding), but cannot forge the `Host` it was opened with.
fn local_host(headers: &HeaderMap) -> bool {
    let mut hosts = headers.get_all(header::HOST).iter();
    let (Some(host), None) = (hosts.next().and_then(|h| h.to_str().ok()), hosts.next()) else { return false };
    let (name, port) = host.split_once(':').unwrap_or((host, "0"));
    matches!(name, "127.0.0.1" | "localhost") && !port.is_empty() && port.bytes().all(|b| b.is_ascii_digit())
}

/// Another page in the browser can neither send `X-Panel` without permission nor hide its origin.
fn from_panel(headers: &HeaderMap) -> bool {
    let text = |name: HeaderName| headers.get(name).map(HeaderValue::as_bytes);
    let same_origin = match (text(header::ORIGIN), text(header::HOST)) {
        (None, _) => true,
        (Some(origin), Some(host)) => origin.strip_prefix(b"http://") == Some(host),
        (Some(_), None) => false,
    };
    text(HeaderName::from_static("x-panel")) == Some(b"1") && same_origin
}

async fn guard(request: Request, next: Next) -> Response {
    let mut response = if local_host(request.headers()) {
        next.run(request).await
    } else {
        refuse(StatusCode::FORBIDDEN, "host recusado")
    };
    for (name, value) in HEADERS {
        response.headers_mut().insert(name, HeaderValue::from_static(value));
    }
    response
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TestState {
    allowed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    reason: Option<&'static str>,
    running: bool,
    open_game: Option<String>,
    /// What feeds the machine now, for the warning before a test. `None` is unknown.
    power: Option<PowerSource>,
    #[serde(skip_serializing_if = "Option::is_none")]
    id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    phase: Option<String>,
}

fn test_state(app: &App, source: &Source, _: &Parameters) -> Answer {
    let running = app.launcher.active() || lock::test_running(&app.real.data);
    let mut state = TestState {
        allowed: app.allow_test,
        reason: (!app.allow_test).then_some("Abra o painel pelo atalho do menu para poder iniciar o teste."),
        running,
        open_game: days::open_game(&app.real),
        power: phlegethon_sensors::power_source(&app.sys),
        id: None,
        phase: None,
    };
    if running && let Some(id) = runs::ids(source)?.pop() {
        let mut log = runs::read(source, &id)?;
        // Older than this, it is the log of the previous test.
        if log.age < 30.0 {
            state.phase = log.samples.pop().map(|s| s.phase);
            state.id = Some(id);
        }
    }
    json(&state)
}

fn start_test(app: &App) -> Answer {
    let already = || Ok(refuse(StatusCode::CONFLICT, "Já existe um teste em andamento."));
    let Ok(_starting) = app.starting.try_lock() else { return already() };
    if app.launcher.active() || lock::test_running(&app.real.data) {
        return already();
    }
    match app.launcher.start() {
        Ok(()) => json(&serde_json::json!({ "ok": true })),
        Err(e) => Ok(refuse(StatusCode::INTERNAL_SERVER_ERROR, &format!("Não foi possível iniciar: {e}"))),
    }
}

fn stop_test(app: &App) -> Answer {
    if !app.launcher.active() {
        let reason = if lock::test_running(&app.real.data) {
            "Este teste foi iniciado pelo terminal: pare com Ctrl+C lá."
        } else {
            "Nenhum teste em andamento."
        };
        return Ok(refuse(StatusCode::CONFLICT, reason));
    }
    match app.launcher.stop() {
        Ok(()) => json(&serde_json::json!({ "ok": true })),
        Err(e) => Ok(refuse(StatusCode::INTERNAL_SERVER_ERROR, &e)),
    }
}

fn run_list(app: &App, source: &Source, _: &Parameters) -> Answer {
    // The tests are judged with what the history knows, so they wait while it is being converted.
    days::has_battery(source)?;
    // Without a place there is no "outside" to talk about.
    let now = app.place.as_ref().and_then(|_| source.weather.at(&[time::now()]).0.pop().flatten());
    let limits = if source.simulated { Limits::default() } else { app.limits };
    json(&serde_json::json!({
        "place": app.place,
        "limits": { "cpu": limits.cpu_c, "gpu": limits.gpu_c, "ssd": limits.ssd_c },
        "phases": runs::phases(),
        "weatherNow": now,
        "runs": runs::list(source)?,
    }))
}

fn no_run() -> Answer {
    Ok(refuse(StatusCode::NOT_FOUND, "rodada não encontrada"))
}

fn run_detail(_: &App, source: &Source, parameters: &Parameters) -> Answer {
    #[derive(Serialize)]
    struct Detail {
        summary: Option<runs::Run>,
        #[serde(flatten)]
        log: runs::Log,
    }
    let id = parameters.get("id");
    if !runs::exists(source, id) {
        return no_run();
    }
    let log = runs::read(source, id)?;
    json(&Detail { summary: runs::summary(source, id, &log), log })
}

fn run_comparison(_: &App, source: &Source, parameters: &Parameters) -> Answer {
    let (a, b) = (parameters.get("from"), parameters.get("to"));
    if !runs::exists(source, a) || !runs::exists(source, b) {
        return no_run();
    }
    match (runs::run(source, a)?, runs::run(source, b)?) {
        (Some(a), Some(b)) => json(&runs::compare(&a, &b)),
        _ => Ok(refuse(StatusCode::UNPROCESSABLE_ENTITY, "rodada vazia")),
    }
}

fn day_list(_: &App, source: &Source, _: &Parameters) -> Answer {
    Ok(json_text(days::list(source)?))
}

fn no_day() -> Answer {
    Ok(refuse(StatusCode::NOT_FOUND, "dia sem medições"))
}

fn day_detail(_: &App, source: &Source, parameters: &Parameters) -> Answer {
    days::detail(source, parameters.get("date"))?.map_or_else(no_day, |detail| json(&detail))
}

fn day_comparison(_: &App, source: &Source, parameters: &Parameters) -> Answer {
    match (days::day(source, parameters.get("from"))?, days::day(source, parameters.get("to"))?) {
        (Some(a), Some(b)) => json(&days::compare(&a, &b)),
        _ => no_day(),
    }
}

fn latest(_: &App, source: &Source, _: &Parameters) -> Answer {
    json(&days::latest(source)?)
}

#[cfg(test)]
pub(crate) mod tests;
