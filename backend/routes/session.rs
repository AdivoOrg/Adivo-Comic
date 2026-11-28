use crate::clock::now_millis;
use crate::errors::{ApiError, ApiResult};
use crate::firebase::rtdb::{self, CasResult};
use crate::firebase::verify::{IdTokenClaims, admin_uid_matches, verify_request};
use crate::limiter;
use crate::routes::catalog::{detail_payload, identifier_of, read_chapter_payload};
use axum::Json;
use axum::extract::{Path, Query};
use axum::http::HeaderMap;
use serde::Deserialize;
use serde_json::{Value, json};
use std::hash::{Hash, Hasher};

const ACCOUNT_LIMIT: u64 = 120;
const HISTORY_LIMIT: u64 = 120;
const HISTORY_MAX_STORED: usize = 200;
const HISTORY_MAX_RETURN: u32 = 100;
const ACTIVITY_LIMIT: u32 = 12;
const LIBRARY_STATUSES: [&str; 5] = ["planning", "reading", "paused", "completed", "dropped"];
const PAGE_GAPS: [&str; 4] = ["none", "small", "medium", "large"];
const USERNAME_ATTEMPTS: usize = 8;
const DAY_MILLIS: u64 = 86_400_000;

pub struct Session {
    pub uid: String,
    pub claims: IdTokenClaims,
}

#[derive(Deserialize)]
pub struct VisibilityBody {
    pub show_history: Option<bool>,
    pub show_library: Option<bool>,
    pub show_activity: Option<bool>,
}

#[derive(Deserialize)]
pub struct ProfileBody {
    pub display_name: Option<String>,
    pub username: Option<String>,
    pub bio: Option<String>,
    pub avatar_url: Option<String>,
    pub visibility: Option<VisibilityBody>,
}

#[derive(Deserialize)]
pub struct LibrarySaveBody {
    pub comic_id: Option<String>,
    pub status: Option<String>,
}

#[derive(Deserialize)]
pub struct LibraryStatusBody {
    pub status: Option<String>,
}

#[derive(Deserialize)]
pub struct HistoryQuery {
    pub limit: Option<u32>,
}

#[derive(Deserialize)]
pub struct HistoryBody {
    pub comic_id: Option<String>,
    pub chapter_id: Option<String>,
    pub page: Option<u64>,
    pub page_count: Option<u64>,
    pub client_updated_at: Option<u64>,
}

#[derive(Deserialize)]
pub struct ReaderBody {
    pub page_gap: Option<String>,
    pub auto_scroll: Option<bool>,
    pub auto_scroll_speed: Option<u32>,
    pub fit_width: Option<bool>,
}

#[derive(Deserialize)]
pub struct SettingsBody {
    pub reader: Option<ReaderBody>,
}

pub async fn require_session(headers: &HeaderMap) -> ApiResult<Session> {
    let authorization = headers
        .get("authorization")
        .and_then(|value| value.to_str().ok());
    let claims = verify_request(authorization)
        .await?
        .ok_or_else(|| ApiError::unauthorized("sign in required"))?;
    Ok(Session {
        uid: claims.sub.clone(),
        claims,
    })
}

async fn require_account_write(session: &Session, limit: u64) -> ApiResult<()> {
    limiter::acquire_at(
        &format!("internal/limiter/account/{}", session.uid),
        limit,
        "Too many account changes. Try again shortly.",
    )
    .await
}

fn clean_line(value: &str) -> String {
    value
        .chars()
        .filter(|character| !character.is_control())
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<&str>>()
        .join(" ")
}

fn validate_display_name(value: &str) -> ApiResult<String> {
    let text = clean_line(value);
    let length = text.chars().count();
    if length >= 1 && length <= 40 {
        Ok(text)
    } else {
        Err(ApiError::bad_request(
            "invalid_display_name",
            "display name must be between 1 and 40 characters",
        ))
    }
}

fn validate_username(value: &str) -> ApiResult<String> {
    let text = value.trim().to_lowercase();
    let valid = text.chars().count() >= 3
        && text.len() <= 20
        && text
            .chars()
            .all(|character| character.is_ascii_lowercase() || character.is_ascii_digit() || character == '_');
    if valid {
        Ok(text)
    } else {
        Err(ApiError::bad_request(
            "invalid_username",
            "username must be 3 to 20 characters using lowercase letters, numbers, or underscore",
        ))
    }
}

fn validate_bio(value: &str) -> ApiResult<String> {
    let text = clean_line(value);
    if text.chars().count() <= 300 {
        Ok(text)
    } else {
        Err(ApiError::bad_request("invalid_bio", "bio must be 300 characters or fewer"))
    }
}

fn validate_avatar(value: &str) -> ApiResult<String> {
    let text = value.trim().to_string();
    let valid = text.is_empty()
        || (text.len() <= 500 && text.starts_with("https://") && !text.chars().any(|character| character.is_whitespace()));
    if valid {
        Ok(text)
    } else {
        Err(ApiError::bad_request(
            "invalid_avatar",
            "avatar must be an https url or empty",
        ))
    }
}

fn validate_status(value: Option<&str>) -> ApiResult<String> {
    match value.map(str::trim).filter(|text| !text.is_empty()) {
        None => Ok("planning".to_string()),
        Some(text) if LIBRARY_STATUSES.contains(&text) => Ok(text.to_string()),
        Some(_) => Err(ApiError::bad_request(
            "invalid_status",
            "status must be planning, reading, paused, completed, or dropped",
        )),
    }
}

fn validate_page_gap(value: &str) -> ApiResult<String> {
    if PAGE_GAPS.contains(&value) {
        Ok(value.to_string())
    } else {
        Err(ApiError::bad_request(
            "invalid_page_gap",
            "page gap must be none, small, medium, or large",
        ))
    }
}

fn truncate(value: &str, max: usize) -> String {
    value.chars().take(max).collect()
}

fn digest(value: &str) -> u64 {
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    value.hash(&mut hasher);
    hasher.finish()
}

fn username_seed(display_name: &str, email: Option<&str>) -> String {
    let source = if display_name.trim().is_empty() {
        email.unwrap_or_default()
    } else {
        display_name
    };
    let local = source.split('@').next().unwrap_or_default();
    let cleaned: String = local
        .chars()
        .map(|character| {
            if character.is_ascii_alphanumeric() {
                character.to_ascii_lowercase()
            } else {
                '_'
            }
        })
        .collect();
    let collapsed: String = cleaned
        .split('_')
        .filter(|part| !part.is_empty())
        .collect::<Vec<&str>>()
        .join("_");
    truncate(&collapsed, 14)
}

fn username_candidates(seed: &str, uid: &str) -> Vec<String> {
    let base = if seed.chars().count() >= 3 {
        seed.trim_matches('_').to_string()
    } else {
        format!("reader_{}", seed)
    };
    let base = truncate(&base, 14);
    let base = if base.chars().count() >= 3 {
        base
    } else {
        format!("{:0>3}", base)
    };
    let mut candidates = vec![base.clone()];
    let seed_hash = digest(&format!("{}:{}", uid, base));
    for attempt in 0..USERNAME_ATTEMPTS {
        let suffix = ((seed_hash >> (attempt * 5)) % 100_000) + u64::from(attempt as u32) * 977;
        let text = format!("{}{}", base, suffix % 100_000);
        candidates.push(truncate(&text, 20));
    }
    candidates
}

async fn claim_username(username: &str, uid: &str) -> ApiResult<bool> {
    let path = format!("usernames/{}", username);
    let read = rtdb::get_with_etag(&path).await?;
    if read.value.as_str() == Some(uid) {
        return Ok(true);
    }
    if !read.value.is_null() {
        return Ok(false);
    }
    match rtdb::put_if_match(&path, &json!(uid), &read.etag).await? {
        CasResult::Applied => Ok(true),
        CasResult::Conflict => Ok(false),
    }
}

async fn acquire_username(seed: &str, uid: &str) -> ApiResult<String> {
    for candidate in username_candidates(seed, uid) {
        if claim_username(&candidate, uid).await? {
            return Ok(candidate);
        }
    }
    Err(ApiError::conflict(
        "username_taken",
        "that username is not available, try another",
    ))
}

fn default_visibility() -> Value {
    json!({ "showHistory": false, "showLibrary": true, "showActivity": true })
}

fn default_stats() -> Value {
    json!({ "saved": 0, "completed": 0, "reading": 0 })
}

fn default_reader() -> Value {
    json!({
        "pageGap": "none",
        "autoScroll": false,
        "autoScrollSpeed": 4,
        "fitWidth": true
    })
}

async fn bootstrap_profile(session: &Session) -> ApiResult<Value> {
    let now = now_millis();
    let token_name = session
        .claims
        .name
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let seed_name = token_name
        .or_else(|| {
            session
                .claims
                .email
                .as_deref()
                .map(|email| email.split('@').next().unwrap_or_default())
                .map(str::trim)
                .filter(|value| !value.is_empty())
        })
        .unwrap_or("Reader");
    let display_name = validate_display_name(seed_name).unwrap_or_else(|_| "Reader".to_string());
    let avatar_url = session
        .claims
        .picture
        .as_deref()
        .and_then(|value| validate_avatar(value).ok())
        .unwrap_or_default();
    let username = acquire_username(&username_seed(&display_name, session.claims.email.as_deref()), &session.uid).await?;
    let profile = json!({
        "displayName": display_name,
        "username": username,
        "bio": "",
        "avatarUrl": avatar_url,
        "createdAt": now,
        "updatedAt": now,
        "visibility": default_visibility(),
        "stats": default_stats()
    });
    rtdb::put(&format!("profiles/{}", session.uid), &profile).await?;
    Ok(profile)
}

pub async fn load_or_bootstrap(session: &Session) -> ApiResult<Value> {
    let existing = rtdb::get(&format!("profiles/{}", session.uid)).await?;
    if existing.is_object() {
        return Ok(existing);
    }
    bootstrap_profile(session).await
}

pub async fn me(headers: HeaderMap) -> ApiResult<Json<Value>> {
    let authorization = headers
        .get("authorization")
        .and_then(|value| value.to_str().ok());
    match verify_request(authorization).await? {
        Some(claims) => Ok(Json(json!({
            "uid": claims.sub,
            "role": if admin_uid_matches(&claims.sub) { "admin" } else { "user" }
        }))),
        None => Ok(Json(json!({
            "uid": null,
            "role": "guest"
        }))),
    }
}

pub async fn get_profile(headers: HeaderMap) -> ApiResult<Json<Value>> {
    let session = require_session(&headers).await?;
    let profile = load_or_bootstrap(&session).await?;
    Ok(Json(json!({ "data": profile_payload(&profile) })))
}

pub async fn put_profile(
    headers: HeaderMap,
    Json(body): Json<ProfileBody>,
) -> ApiResult<Json<Value>> {
    let session = require_session(&headers).await?;
    require_account_write(&session, ACCOUNT_LIMIT).await?;
    let mut profile = load_or_bootstrap(&session).await?;
    if let Some(display_name) = body.display_name {
        let cleaned = validate_display_name(&display_name)?;
        profile["displayName"] = json!(cleaned);
    }
    if let Some(bio) = body.bio {
        let cleaned = validate_bio(&bio)?;
        profile["bio"] = json!(cleaned);
    }
    if let Some(avatar_url) = body.avatar_url {
        let cleaned = validate_avatar(&avatar_url)?;
        profile["avatarUrl"] = json!(cleaned);
    }
    if let Some(username) = body.username {
        let cleaned = validate_username(&username)?;
        let current = profile
            .get("username")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        if !current.is_empty() && current != cleaned {
            return Err(ApiError::conflict(
                "username_locked",
                "username cannot be changed after it is set",
            ));
        }
        if current.is_empty() {
            let claimed = claim_username(&cleaned, &session.uid).await?;
            if !claimed {
                return Err(ApiError::conflict(
                    "username_taken",
                    "that username is already taken",
                ));
            }
            profile["username"] = json!(cleaned);
        }
    }
    if let Some(visibility) = body.visibility {
        let mut current = profile
            .get("visibility")
            .cloned()
            .filter(|value| value.is_object())
            .unwrap_or_else(default_visibility);
        if let Some(value) = visibility.show_history {
            current["showHistory"] = json!(value);
        }
        if let Some(value) = visibility.show_library {
            current["showLibrary"] = json!(value);
        }
        if let Some(value) = visibility.show_activity {
            current["showActivity"] = json!(value);
        }
        profile["visibility"] = current;
    }
    if profile
        .get("username")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .is_empty()
    {
        let username =
            acquire_username(&username_seed("Reader", session.claims.email.as_deref()), &session.uid).await?;
        profile["username"] = json!(username);
    }
    if !profile.get("stats").map_or(false, Value::is_object) {
        profile["stats"] = default_stats();
    }
    profile["updatedAt"] = json!(now_millis());
    rtdb::put(&format!("profiles/{}", session.uid), &profile).await?;
    Ok(Json(json!({ "data": profile_payload(&profile) })))
}

fn bool_flag(value: &Value, key: &str, fallback: bool) -> bool {
    value.get(key).and_then(Value::as_bool).unwrap_or(fallback)
}

fn number_or_zero(value: &Value, key: &str) -> u64 {
    value.get(key).and_then(Value::as_u64).unwrap_or(0)
}

fn text_or_empty<'a>(value: &'a Value, key: &str) -> &'a str {
    value.get(key).and_then(Value::as_str).unwrap_or_default()
}

fn profile_payload(profile: &Value) -> Value {
    let visibility = profile.get("visibility").cloned().unwrap_or(Value::Null);
    let stats = profile.get("stats").cloned().unwrap_or(Value::Null);
    json!({
        "display_name": text_or_empty(profile, "displayName"),
        "username": text_or_empty(profile, "username"),
        "bio": text_or_empty(profile, "bio"),
        "avatar_url": text_or_empty(profile, "avatarUrl"),
        "created_at": profile.get("createdAt").and_then(Value::as_u64),
        "updated_at": profile.get("updatedAt").and_then(Value::as_u64),
        "visibility": {
            "show_history": bool_flag(&visibility, "showHistory", false),
            "show_library": bool_flag(&visibility, "showLibrary", true),
            "show_activity": bool_flag(&visibility, "showActivity", true)
        },
        "stats": {
            "saved": number_or_zero(&stats, "saved"),
            "reading": number_or_zero(&stats, "reading"),
            "completed": number_or_zero(&stats, "completed")
        }
    })
}

fn library_payload(entry: &Value) -> Value {
    json!({
        "comic_id": text_or_empty(entry, "comicId"),
        "title": text_or_empty(entry, "title"),
        "poster": text_or_empty(entry, "poster"),
        "type": text_or_empty(entry, "type"),
        "status": if entry.get("status").and_then(Value::as_str).unwrap_or("planning").is_empty() {
            "planning"
        } else {
            entry.get("status").and_then(Value::as_str).unwrap_or("planning")
        },
        "saved_at": number_or_zero(entry, "savedAt"),
        "updated_at": number_or_zero(entry, "updatedAt")
    })
}

fn history_payload(entry: &Value) -> Value {
    json!({
        "comic_id": text_or_empty(entry, "comicId"),
        "title": text_or_empty(entry, "title"),
        "poster": text_or_empty(entry, "poster"),
        "chapter_id": entry.get("chapterId").and_then(Value::as_str).unwrap_or_default(),
        "chapter_label": text_or_empty(entry, "chapterLabel"),
        "lang": text_or_empty(entry, "lang"),
        "page": number_or_zero(entry, "page"),
        "page_count": number_or_zero(entry, "pageCount"),
        "updated_at": number_or_zero(entry, "updatedAt")
    })
}

fn reader_payload(reader: &Value) -> Value {
    json!({
        "page_gap": text_or_empty(reader, "pageGap"),
        "auto_scroll": bool_flag(reader, "autoScroll", false),
        "auto_scroll_speed": number_or_zero(reader, "autoScrollSpeed"),
        "fit_width": bool_flag(reader, "fitWidth", true)
    })
}

fn library_items(value: &Value) -> Vec<Value> {
    let mut items: Vec<Value> = value
        .as_object()
        .map(|map| map.values().cloned().collect())
        .unwrap_or_default();
    items.sort_by(|left, right| {
        let left_at = left.get("updatedAt").and_then(Value::as_u64).unwrap_or(0);
        let right_at = right.get("updatedAt").and_then(Value::as_u64).unwrap_or(0);
        right_at.cmp(&left_at)
    });
    items
}

async fn refresh_stats(uid: &str) -> ApiResult<()> {
    let profile = rtdb::get(&format!("profiles/{}", uid)).await?;
    if !profile.is_object() {
        return Ok(());
    }
    let library = rtdb::get(&format!("users/{}/library", uid)).await?;
    let items = library_items(&library);
    let reading = items
        .iter()
        .filter(|item| item.get("status").and_then(Value::as_str) == Some("reading"))
        .count();
    let completed = items
        .iter()
        .filter(|item| item.get("status").and_then(Value::as_str) == Some("completed"))
        .count();
    let stats = json!({
        "saved": items.len(),
        "reading": reading,
        "completed": completed
    });
    rtdb::put(&format!("profiles/{}/stats", uid), &stats).await
}

pub async fn list_library(headers: HeaderMap) -> ApiResult<Json<Value>> {
    let session = require_session(&headers).await?;
    let value = rtdb::get(&format!("users/{}/library", session.uid)).await?;
    let items: Vec<Value> = library_items(&value).iter().map(library_payload).collect();
    Ok(Json(json!({ "data": items, "count": items.len() })))
}

pub async fn save_library(
    headers: HeaderMap,
    Json(body): Json<LibrarySaveBody>,
) -> ApiResult<Json<Value>> {
    let session = require_session(&headers).await?;
    require_account_write(&session, ACCOUNT_LIMIT).await?;
    let comic_id = identifier_of(body.comic_id.unwrap_or_default().trim())?;
    let status = validate_status(body.status.as_deref())?;
    let path = format!("users/{}/library/{}", session.uid, comic_id);
    let existing = rtdb::get(&path).await?;
    let now = now_millis();
    let entry = if existing.is_object() {
        let mut next = existing;
        next["status"] = json!(status);
        next["updatedAt"] = json!(now);
        next
    } else {
        let detail = detail_payload(&comic_id)
            .await?
            .ok_or_else(|| ApiError::not_found("comic not found"))?;
        let poster = detail
            .poster
            .as_deref()
            .map(str::trim)
            .filter(|value| value.starts_with("https://") && value.len() <= 2000)
            .ok_or_else(|| {
                ApiError::bad_request("unsupported_comic", "this comic has no poster to save")
            })?;
        let kind = match detail.kind.as_str() {
            "manga" | "manhwa" | "manhua" => detail.kind.clone(),
            _ => "other".to_string(),
        };
        json!({
            "comicId": comic_id,
            "title": truncate(&detail.title, 200),
            "poster": poster,
            "type": kind,
            "status": status,
            "savedAt": now,
            "updatedAt": now
        })
    };
    rtdb::put(&path, &entry).await?;
    refresh_stats(&session.uid).await?;
    Ok(Json(json!({ "data": library_payload(&entry) })))
}

pub async fn update_library(
    headers: HeaderMap,
    Path(comic_id): Path<String>,
    Json(body): Json<LibraryStatusBody>,
) -> ApiResult<Json<Value>> {
    let session = require_session(&headers).await?;
    require_account_write(&session, ACCOUNT_LIMIT).await?;
    let comic_id = identifier_of(comic_id.trim())?;
    let status = validate_status(body.status.as_deref())?;
    let path = format!("users/{}/library/{}", session.uid, comic_id);
    let existing = rtdb::get(&path).await?;
    if !existing.is_object() {
        return Err(ApiError::not_found("library entry not found"));
    }
    let mut entry = existing;
    entry["status"] = json!(status);
    entry["updatedAt"] = json!(now_millis());
    rtdb::put(&path, &entry).await?;
    refresh_stats(&session.uid).await?;
    Ok(Json(json!({ "data": library_payload(&entry) })))
}

pub async fn remove_library(headers: HeaderMap, Path(comic_id): Path<String>) -> ApiResult<Json<Value>> {
    let session = require_session(&headers).await?;
    require_account_write(&session, ACCOUNT_LIMIT).await?;
    let comic_id = identifier_of(comic_id.trim())?;
    rtdb::put(
        &format!("users/{}/library/{}", session.uid, comic_id),
        &Value::Null,
    )
    .await?;
    refresh_stats(&session.uid).await?;
    Ok(Json(json!({ "data": { "removed": comic_id } })))
}

fn history_items(value: &Value) -> Vec<Value> {
    let mut items: Vec<Value> = value
        .as_object()
        .map(|map| {
            map.iter()
                .map(|(id, entry)| {
                    let mut item = entry.clone();
                    if let Some(object) = item.as_object_mut() {
                        object.insert("comicId".to_string(), json!(id));
                    }
                    item
                })
                .collect()
        })
        .unwrap_or_default();
    items.sort_by(|left, right| {
        let left_at = left.get("updatedAt").and_then(Value::as_u64).unwrap_or(0);
        let right_at = right.get("updatedAt").and_then(Value::as_u64).unwrap_or(0);
        right_at.cmp(&left_at)
    });
    items
}

const READER_KEYS: [&str; 4] = ["pageGap", "autoScroll", "autoScrollSpeed", "fitWidth"];

async fn reader_settings(uid: &str) -> ApiResult<Value> {
    let stored = rtdb::get(&format!("users/{}/private/reader", uid)).await?;
    let mut reader = default_reader();
    if stored.is_object() {
        for key in READER_KEYS {
            if let Some(value) = stored.get(key) {
                reader[key] = value.clone();
            }
        }
    }
    Ok(reader)
}

fn sanitize_lang(value: &str) -> String {
    let text: String = value
        .chars()
        .filter(|character| character.is_ascii_alphanumeric() || *character == '-')
        .take(8)
        .collect();
    if text.chars().count() >= 2 {
        text
    } else {
        "en".to_string()
    }
}

fn clamp_event_time(client_updated_at: Option<u64>, now: u64) -> u64 {
    match client_updated_at {
        None => now,
        Some(value) if value == 0 => now,
        Some(value) => value.min(now).max(now.saturating_sub(DAY_MILLIS)),
    }
}

async fn prune_history(uid: &str) -> ApiResult<()> {
    let value = rtdb::get(&format!("users/{}/history", uid)).await?;
    let items = history_items(&value);
    if items.len() <= HISTORY_MAX_STORED {
        return Ok(());
    }
    for item in items.iter().skip(HISTORY_MAX_STORED) {
        if let Some(comic_id) = item.get("comicId").and_then(Value::as_str) {
            rtdb::put(
                &format!("users/{}/history/{}", uid, comic_id),
                &Value::Null,
            )
            .await?;
        }
    }
    Ok(())
}

pub async fn list_history(
    headers: HeaderMap,
    Query(query): Query<HistoryQuery>,
) -> ApiResult<Json<Value>> {
    let session = require_session(&headers).await?;
    let limit = query.limit.unwrap_or(50).clamp(1, HISTORY_MAX_RETURN);
    let value = rtdb::get_recent(
        &format!("users/{}/history", session.uid),
        "\"updatedAt\"",
        limit,
    )
    .await?;
    let items: Vec<Value> = history_items(&value)
        .into_iter()
        .take(limit as usize)
        .map(|item| history_payload(&item))
        .collect();
    Ok(Json(json!({ "data": items, "count": items.len() })))
}

pub async fn save_history(
    headers: HeaderMap,
    Json(body): Json<HistoryBody>,
) -> ApiResult<Json<Value>> {
    let session = require_session(&headers).await?;
    require_account_write(&session, HISTORY_LIMIT).await?;
    let comic_id = identifier_of(body.comic_id.as_deref().unwrap_or_default().trim())?;
    let chapter_id = identifier_of(body.chapter_id.as_deref().unwrap_or_default().trim())?;
    let now = now_millis();
    let event_time = clamp_event_time(body.client_updated_at, now);
    let path = format!("users/{}/history/{}", session.uid, comic_id);
    let existing = rtdb::get(&path).await?;
    let stored_time = existing.get("updatedAt").and_then(Value::as_u64).unwrap_or(0);
    if existing.is_object() && stored_time > event_time {
        return Ok(Json(json!({
            "data": history_payload(&existing),
            "applied": false
        })));
    }
    let chapter = match read_chapter_payload(&chapter_id).await {
        Ok(chapter) => chapter.ok_or_else(|| ApiError::not_found("chapter not found"))?,
        Err(error) if error.is_unavailable_upstream() => {
            return refresh_stored_history(&path, &existing, &chapter_id, &body, event_time).await;
        }
        Err(error) => return Err(error),
    };
    let detail = match detail_payload(&comic_id).await {
        Ok(detail) => detail.ok_or_else(|| ApiError::not_found("comic not found"))?,
        Err(error) if error.is_unavailable_upstream() => {
            return refresh_stored_history(&path, &existing, &chapter_id, &body, event_time).await;
        }
        Err(error) => return Err(error),
    };
    let poster = detail
        .poster
        .as_deref()
        .map(str::trim)
        .filter(|value| value.starts_with("https://") && value.len() <= 2000)
        .unwrap_or_default();
    if poster.is_empty() {
        return Err(ApiError::bad_request(
            "unsupported_comic",
            "this comic has no poster to record",
        ));
    }
    let page_count = body
        .page_count
        .filter(|value| *value > 0 && *value <= 1000)
        .unwrap_or(chapter.total_pages.max(0) as u64);
    let page = body.page.unwrap_or(0).min(page_count);
    let entry = json!({
        "comicId": comic_id,
        "title": truncate(&detail.title, 200),
        "poster": poster,
        "chapterId": chapter_id,
        "chapterLabel": truncate(
            &crate::routes::catalog::chapter_label(chapter.number, &chapter.title),
            80,
        ),
        "lang": sanitize_lang(&chapter.lang),
        "page": page,
        "pageCount": page_count,
        "updatedAt": event_time.max(stored_time)
    });
    rtdb::put(&path, &entry).await?;
    if !existing.is_object() {
        prune_history(&session.uid).await?;
    }
    Ok(Json(json!({ "data": history_payload(&entry), "applied": true })))
}


async fn refresh_stored_history(
    path: &str,
    existing: &Value,
    chapter_id: &str,
    body: &HistoryBody,
    event_time: u64,
) -> ApiResult<Json<Value>> {
    let stored_chapter = existing
        .get("chapterId")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let poster = existing
        .get("poster")
        .and_then(Value::as_str)
        .unwrap_or_default();
    if !existing.is_object() || stored_chapter != chapter_id || poster.is_empty() {
        return Err(ApiError::upstream(
            "catalog is unavailable, so this progress update could not be enriched",
        ));
    }
    let stored_pages = existing.get("pageCount").and_then(Value::as_u64).unwrap_or(0);
    let page_count = body
        .page_count
        .filter(|value| *value > 0 && *value <= 1000)
        .unwrap_or(stored_pages);
    let page = body.page.unwrap_or(0).min(page_count);
    let mut entry = existing.clone();
    if let Some(object) = entry.as_object_mut() {
        object.insert("page".to_string(), json!(page));
        object.insert("pageCount".to_string(), json!(page_count));
        object.insert(
            "updatedAt".to_string(),
            json!(event_time.max(existing.get("updatedAt").and_then(Value::as_u64).unwrap_or(0))),
        );
    }
    rtdb::put(path, &entry).await?;
    Ok(Json(json!({ "data": history_payload(&entry), "applied": true })))
}

pub async fn remove_history(headers: HeaderMap, Path(comic_id): Path<String>) -> ApiResult<Json<Value>> {
    let session = require_session(&headers).await?;
    require_account_write(&session, ACCOUNT_LIMIT).await?;
    let comic_id = identifier_of(comic_id.trim())?;
    rtdb::put(
        &format!("users/{}/history/{}", session.uid, comic_id),
        &Value::Null,
    )
    .await?;
    Ok(Json(json!({ "data": { "removed": comic_id } })))
}

pub async fn clear_history(headers: HeaderMap) -> ApiResult<Json<Value>> {
    let session = require_session(&headers).await?;
    require_account_write(&session, ACCOUNT_LIMIT).await?;
    rtdb::put(&format!("users/{}/history", session.uid), &Value::Null).await?;
    Ok(Json(json!({ "data": { "cleared": true } })))
}

pub async fn get_settings(headers: HeaderMap) -> ApiResult<Json<Value>> {
    let session = require_session(&headers).await?;
    let reader = reader_settings(&session.uid).await?;
    Ok(Json(json!({ "data": { "reader": reader_payload(&reader) } })))
}

pub async fn put_settings(
    headers: HeaderMap,
    Json(body): Json<SettingsBody>,
) -> ApiResult<Json<Value>> {
    let session = require_session(&headers).await?;
    require_account_write(&session, ACCOUNT_LIMIT).await?;
    let mut reader = reader_settings(&session.uid).await?;
    let changes = body.reader.ok_or_else(|| {
        ApiError::bad_request("invalid_request", "reader preferences are required")
    })?;
    if let Some(page_gap) = changes.page_gap {
        let cleaned = validate_page_gap(page_gap.trim())?;
        reader["pageGap"] = json!(cleaned);
    }
    if let Some(auto_scroll) = changes.auto_scroll {
        reader["autoScroll"] = json!(auto_scroll);
    }
    if let Some(speed) = changes.auto_scroll_speed {
        if speed < 1 || speed > 10 {
            return Err(ApiError::bad_request(
                "invalid_speed",
                "auto scroll speed must be between 1 and 10",
            ));
        }
        reader["autoScrollSpeed"] = json!(speed);
    }
    if let Some(fit_width) = changes.fit_width {
        reader["fitWidth"] = json!(fit_width);
    }
    rtdb::put(&format!("users/{}/private/reader", session.uid), &reader).await?;
    Ok(Json(json!({ "data": { "reader": reader_payload(&reader) } })))
}

pub async fn resolve_username(username: &str) -> ApiResult<(String, Value)> {
    let cleaned = validate_username(username)?;
    let uid = rtdb::get(&format!("usernames/{}", cleaned)).await?.as_str()
        .unwrap_or_default()
        .to_string();
    if uid.is_empty() {
        return Err(ApiError::not_found("profile not found"));
    }
    let profile = rtdb::get(&format!("profiles/{}", uid)).await?;
    if !profile.is_object() {
        return Err(ApiError::not_found("profile not found"));
    }
    Ok((uid, profile))
}

fn visibility_flag(profile: &Value, key: &str) -> bool {
    profile
        .get("visibility")
        .and_then(|visibility| visibility.get(key))
        .and_then(Value::as_bool)
        .unwrap_or(false)
}

pub async fn public_profile(Path(username): Path<String>) -> ApiResult<Json<Value>> {
    let (_, profile) = resolve_username(&username).await?;
    let payload = profile_payload(&profile);
    let show_activity = visibility_flag(&profile, "showActivity");
    let show_library = visibility_flag(&profile, "showLibrary");
    let stats = payload.get("stats").cloned().unwrap_or_else(default_stats);
    let visible_stats = json!({
        "saved": if show_library { number_or_zero(&stats, "saved") } else { 0 },
        "reading": if show_activity { number_or_zero(&stats, "reading") } else { 0 },
        "completed": if show_activity { number_or_zero(&stats, "completed") } else { 0 }
    });
    Ok(Json(json!({
        "data": {
            "username": payload.get("username"),
            "display_name": payload.get("display_name"),
            "bio": payload.get("bio"),
            "avatar_url": payload.get("avatar_url"),
            "member_since": payload.get("created_at"),
            "stats": visible_stats,
            "show_history": visibility_flag(&profile, "showHistory")
        }
    })))
}

pub async fn public_activity(Path(username): Path<String>) -> ApiResult<Json<Value>> {
    let (uid, profile) = resolve_username(&username).await?;
    if !visibility_flag(&profile, "showHistory") {
        return Ok(Json(json!({ "data": [] })));
    }
    let value =
        rtdb::get_recent(&format!("users/{}/history", uid), "\"updatedAt\"", ACTIVITY_LIMIT).await?;
    let items: Vec<Value> = history_items(&value)
        .into_iter()
        .take(ACTIVITY_LIMIT as usize)
        .map(|item| {
            json!({
                "comic_id": item.get("comicId"),
                "title": item.get("title"),
                "poster": item.get("poster"),
                "chapter_label": item.get("chapterLabel"),
                "lang": item.get("lang"),
                "updated_at": item.get("updatedAt")
            })
        })
        .collect();
    Ok(Json(json!({ "data": items })))
}
