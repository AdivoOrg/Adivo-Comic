pub mod admin;
pub mod announcements;
pub mod catalog;
pub mod community;
pub mod moderation;
pub mod notifications;
pub mod reactions;
pub mod session;

use crate::errors::ApiError;
use axum::Router;
use axum::extract::DefaultBodyLimit;
use axum::http::StatusCode;
use axum::middleware;
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, patch, post};

pub fn router() -> Router {
    Router::new()
        .route("/api/health", get(catalog::health))
        .route("/api/me", get(session::me))
        .route("/api/announcements", get(announcements::public_list))
        .route("/api/profiles/{username}", get(session::public_profile))
        .route("/api/profiles/{username}/activity", get(session::public_activity))
        .route("/api/me/profile", get(session::get_profile).put(session::put_profile))
        .route("/api/me/library", get(session::list_library).post(session::save_library))
        .route(
            "/api/me/library/{comic_id}",
            patch(session::update_library).delete(session::remove_library),
        )
        .route(
            "/api/me/history",
            get(session::list_history).post(session::save_history).delete(session::clear_history),
        )
        .route("/api/me/history/{comic_id}", delete(session::remove_history))
        .route("/api/me/settings", get(session::get_settings).put(session::put_settings))
        .route(
            "/api/discussions",
            get(community::list_discussions).post(community::create_discussion),
        )
        .route(
            "/api/discussions/{id}",
            get(community::get_discussion)
                .patch(community::update_discussion)
                .delete(community::delete_discussion),
        )
        .route(
            "/api/discussions/{id}/replies",
            get(community::list_replies).post(community::create_reply),
        )
        .route(
            "/api/discussions/{id}/replies/{reply_id}",
            patch(community::update_reply).delete(community::delete_reply),
        )
        .route("/api/reports", post(community::create_report))
        .route("/api/profiles/{username}/posts", get(community::profile_posts))
        .route("/api/me/notifications", get(notifications::list))
        .route("/api/me/notifications/read", post(notifications::mark_read))
        .route("/api/comics/featured", get(catalog::featured))
        .route("/api/comics/popular", get(catalog::popular))
        .route("/api/comics/catalog", get(catalog::catalog))
        .route("/api/comics/latest", get(catalog::latest))
        .route("/api/comics/recent", get(catalog::recent))
        .route("/api/comics/recommendations", get(catalog::recommendations))
        .route("/api/comics/search", get(catalog::search))
        .route("/api/comics/suggest", get(catalog::suggest))
        .route("/api/comics/filters", get(catalog::filters))
        .route("/api/comics/{id}/chapters", get(catalog::chapters))
        .route("/api/comics/{id}/similar", get(catalog::similar))
        .route("/api/comics/{id}", get(catalog::detail))
        .route("/api/chapters/{id}", get(catalog::read_chapter))
        .route("/api/reactions", get(reactions::list_counts).post(reactions::toggle))
        .route("/api/admin/users", get(admin::users))
        .route("/api/admin/users/{uid}/status", post(admin::set_status))
        .route("/api/admin/users/{uid}/revoke-sessions", post(admin::revoke_sessions))
        .route(
            "/api/admin/announcements",
            get(announcements::list).post(announcements::create),
        )
        .route(
            "/api/admin/announcements/{id}",
            patch(announcements::update).delete(announcements::delete),
        )
        .route(
            "/api/admin/curation",
            get(admin::get_curation).put(admin::put_curation),
        )
        .route("/api/admin/reports", get(moderation::list_reports))
        .route("/api/admin/reports/{id}", patch(moderation::update_report))
        .route("/api/admin/discussions", get(moderation::admin_feed))
        .route("/api/admin/discussions/{id}", get(moderation::admin_discussion))
        .route(
            "/api/admin/discussions/{id}/status",
            post(moderation::set_discussion_status),
        )
        .route(
            "/api/admin/discussions/{id}/replies/{reply_id}/status",
            post(moderation::set_reply_status),
        )
        .route("/api/admin/audit", get(admin::audit_log))
        .route("/api/admin/overview", get(admin::overview))
        .layer(middleware::map_response(normalize_oversize))
        .layer(DefaultBodyLimit::max(64 * 1024))
        .fallback(fallback)
}

async fn normalize_oversize(response: Response) -> Response {
    if response.status() == StatusCode::PAYLOAD_TOO_LARGE {
        return ApiError::new(
            StatusCode::PAYLOAD_TOO_LARGE,
            "payload_too_large",
            "Request body is too large.",
        )
        .into_response();
    }
    response
}

async fn fallback() -> ApiError {
    ApiError::not_found("endpoint not found")
}
