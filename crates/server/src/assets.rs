//! The panel, compiled into the binary from `ui/dist`.
use axum::{
    body::Body,
    http::{HeaderValue, StatusCode, header},
    response::{Html, IntoResponse, Response},
};
use rust_embed::{EmbeddedFile, RustEmbed};

#[derive(RustEmbed)]
#[folder = "../../ui/dist"]
#[allow_missing = true]
struct Dist;

const NOT_BUILT: &str = "<!doctype html><html lang=\"pt-BR\"><meta charset=\"utf-8\"><title>Phlegethon</title>\
<body style=\"font:16px/1.5 system-ui;max-width:36rem;margin:15vh auto;padding:0 1rem\">\
<h1>Interface não incluída</h1><p>Este executável foi compilado sem a interface. Na raiz do repositório, rode:</p>\
<pre>cd ui && bun install && bun run build\ncd .. && cargo build --release</pre>\
<p>A API em <code>/api/</code> funciona normalmente.</p>";

pub fn serve(path: &str) -> Response {
    answer(path, Dist::get)
}

fn answer(path: &str, get: impl Fn(&str) -> Option<EmbeddedFile>) -> Response {
    let path = path.trim_start_matches('/');
    // Any unknown path is the application itself.
    let (path, file) = match get(path).filter(|_| !path.is_empty()) {
        Some(file) => (path, file),
        None => match get("index.html") {
            Some(file) => ("index.html", file),
            None => return (StatusCode::SERVICE_UNAVAILABLE, Html(NOT_BUILT)).into_response(),
        },
    };
    // Vite puts a content hash in every name under assets/.
    let cache = if path.starts_with("assets/") { "public, max-age=31536000, immutable" } else { "no-cache" };
    let mut response = Response::new(Body::from(file.data));
    response.headers_mut().insert(header::CONTENT_TYPE, HeaderValue::from_static(content_type(path)));
    response.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static(cache));
    response
}

/// With `nosniff`, a wrong type here means a page that does not load.
fn content_type(path: &str) -> &'static str {
    match path.rsplit_once('.').map_or("", |(_, extension)| extension) {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" | "map" => "application/json",
        "webmanifest" => "application/manifest+json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "wasm" => "application/wasm",
        "txt" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rust_embed::Metadata;

    fn fake(path: &str) -> Option<EmbeddedFile> {
        ["index.html", "favicon.svg", "assets/index-abc.js"].contains(&path).then(|| EmbeddedFile {
            data: path.as_bytes().to_vec().into(),
            metadata: Metadata::__rust_embed_new([0; 32], None, None),
        })
    }

    #[test]
    fn long_cache_only_with_a_hash_and_fallback_to_the_app() {
        for (path, kind, cache) in [
            ("/", "text/html; charset=utf-8", "no-cache"),
            ("/dias/2026-12-28", "text/html; charset=utf-8", "no-cache"),
            ("/assets/gone-123.js", "text/html; charset=utf-8", "no-cache"),
            ("/../../etc/passwd", "text/html; charset=utf-8", "no-cache"),
            ("/favicon.svg", "image/svg+xml", "no-cache"),
            ("/assets/index-abc.js", "text/javascript; charset=utf-8", "public, max-age=31536000, immutable"),
        ] {
            let r = answer(path, fake);
            assert_eq!(r.status(), StatusCode::OK, "{path}");
            assert_eq!(r.headers()[header::CONTENT_TYPE], kind, "{path}");
            assert_eq!(r.headers()[header::CACHE_CONTROL], cache, "{path}");
        }
    }

    #[test]
    fn without_a_build_it_says_how_to_make_one() {
        let r = answer("/", |_| None);
        assert_eq!(r.status(), StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(r.headers()[header::CONTENT_TYPE], "text/html; charset=utf-8");
    }
}
