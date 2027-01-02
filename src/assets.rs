use axum::{
    extract::Path,
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
};

pub const INDEX_HTML: &str = include_str!("../web/templates/index.html");
pub const DEV_INTERFACE_HTML: &str = include_str!("../web/templates/dev_interface.html");
pub const LOGIN_HTML: &str = include_str!("../web/templates/login.html");

const CSS: &str = "text/css; charset=utf-8";
const SVG: &str = "image/svg+xml; charset=utf-8";
const JS: &str = "application/javascript; charset=utf-8";

macro_rules! static_assets {
    ($($path:literal => $mime:expr),* $(,)?) => {
        fn lookup(path: &str) -> Option<(&'static str, &'static str)> {
            match path {
                $($path => Some((include_str!(concat!("../web/static/", $path)), $mime)),)*
                _ => None,
            }
        }
    };
}

static_assets! {
    "css/login.css" => CSS,
    "css/main.css" => CSS,
    "css/md3e.css" => CSS,
    "css/tokens.css" => CSS,
    "css/base.css" => CSS,
    "css/layout.css" => CSS,
    "css/components.css" => CSS,
    "css/features.css" => CSS,
    "icons/sprite.svg" => SVG,
    "js/app.js" => JS,
    "js/md3e-app.js" => JS,
    "js/vendor/material-web.js" => JS,
    "js/login.js" => JS,
    "js/core/event-bus.js" => JS,
    "js/core/store.js" => JS,
    "js/core/http.js" => JS,
    "js/core/boundary.js" => JS,
    "js/core/poller.js" => JS,
    "js/core/dom.js" => JS,
    "js/core/icon-motion.js" => JS,
    "js/core/monet.js" => JS,
    "js/core/motion.js" => JS,
    "js/core/overlays.js" => JS,
    "js/core/storage.js" => JS,
    "js/api/index.js" => JS,
    "js/api/contracts.js" => JS,
    "js/api/rooms.js" => JS,
    "js/api/queue.js" => JS,
    "js/api/media.js" => JS,
    "js/api/auth.js" => JS,
    "js/api/ncm-account.js" => JS,
    "js/api/bili-account.js" => JS,
    "js/sources/registry.js" => JS,
    "js/sources/ncm.js" => JS,
    "js/sources/playlist.js" => JS,
    "js/sources/bilibili.js" => JS,
    "js/shell.js" => JS,
    "js/bootstrap.js" => JS,
    "js/services/room-session.js" => JS,
    "js/services/queue-commands.js" => JS,
    "js/services/admin-session.js" => JS,
    "js/features/room-stage.js" => JS,
    "js/features/queue-panel.js" => JS,
    "js/features/search-hub.js" => JS,
    "js/features/auth-admin.js" => JS,
    "js/features/ncm-account.js" => JS,
    "js/features/bili-account.js" => JS,
}

pub async fn serve_static(Path(path): Path<String>) -> Response {
    let Some((content, content_type)) = lookup(path.trim_start_matches('/')) else {
        return StatusCode::NOT_FOUND.into_response();
    };

    let mut headers = HeaderMap::new();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static(content_type),
    );
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("no-cache, no-store, must-revalidate"),
    );
    headers.insert(header::PRAGMA, HeaderValue::from_static("no-cache"));
    headers.insert(header::EXPIRES, HeaderValue::from_static("0"));

    (StatusCode::OK, headers, content).into_response()
}
