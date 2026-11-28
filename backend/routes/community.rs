use crate::clock::now_millis;
use crate::errors::{ApiError, ApiResult};
use crate::firebase::rtdb::{self, CasResult};
use crate::firebase::verify::verify_request;
use crate::limiter;
use crate::routes::catalog::{detail_payload, identifier_of};
use crate::routes::notifications::{prune_notifications, write_notification};
use crate::routes::session::{Session, load_or_bootstrap, require_session, resolve_username};
use axum::Json;
use axum::extract::{Path, Query};
use axum::http::HeaderMap;
use serde::Deserialize;
use serde_json::{Map, Value, json};
use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

pub const DISCUSSION_TYPES: [&str; 3] = ["post", "review", "recommendation"];
pub const DISCUSSION_CONTEXTS: [&str; 3] = ["community", "comic", "chapter"];
pub const CONTENT_STATUSES: [&str; 3] = ["published", "removed", "deleted"];
pub const REPORT_REASONS: [&str; 4] = ["spoiler", "spam", "harassment", "other"];

const POST_RATE: u64 = 6;
const REPLY_RATE: u64 = 20;
const REPORT_RATE: u64 = 10;
const EDIT_RATE: u64 = 30;
const TITLE_MAX: usize = 120;
const BODY_MIN: usize = 3;
const BODY_MAX: usize = 2000;
const NOTE_MAX: usize = 600;
const REPLY_MAX: usize = 1200;
const REPORT_DETAIL_MAX: usize = 300;
pub const EXCERPT_MAX: usize = 240;
const PAGE_DEFAULT: u32 = 20;
const PAGE_MAX: u32 = 50;
const DEDUP_WINDOW: u64 = 120_000;
const REVERSE_BASE: u64 = 9_999_999_999_999;
const CAS_ATTEMPTS: usize = 6;
static SEQUENCE: AtomicU32 = AtomicU32::new(0);

#[derive(Deserialize)]
pub struct FeedQuery {
    pub context: Option<String>,
    pub comic_id: Option<String>,
    pub chapter_id: Option<String>,
    #[serde(rename = "type")]
    pub kind: Option<String>,
    pub limit: Option<u32>,
    pub cursor: Option<String>,
}

#[derive(Deserialize)]
pub struct PageQuery {
    pub limit: Option<u32>,
    pub cursor: Option<String>,
}

#[derive(Deserialize)]
pub struct DiscussionBody {
    #[serde(rename = "type")]
    pub kind: Option<String>,
    pub context: Option<String>,
    pub comic_id: Option<String>,
    pub chapter_id: Option<String>,
    pub title: Option<String>,
    pub body: Option<String>,
    pub spoiler: Option<bool>,
}

#[derive(Deserialize)]
pub struct EditBody {
    pub title: Option<String>,
    pub body: Option<String>,
    pub spoiler: Option<bool>,
}

#[derive(Deserialize)]
pub struct ReplyBody {
    pub body: Option<String>,
    pub spoiler: Option<bool>,
    pub reply_to: Option<String>,
}

#[derive(Deserialize)]
pub struct ReportBody {
    pub target_type: Option<String>,
    pub target_id: Option<String>,
    pub parent_id: Option<String>,
    pub reason: Option<String>,
    pub detail: Option<String>,
}

fn push_id(prefix: &str) -> String {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default();
    let millis = now.as_secs().saturating_mul(1000) + u64::from(now.subsec_millis());
    let sequence = SEQUENCE.fetch_add(1, Ordering::Relaxed);
    let salt = (u64::from(sequence) ^ (u64::from(now.subsec_nanos()) >> 10)) & 0xffff;
    format!("{prefix}{:013}-{:04x}", millis, salt)
}

fn digest_id(prefix: &str, parts: &[&str]) -> String {
    let mut hasher = DefaultHasher::new();
    for part in parts {
        part.hash(&mut hasher);
        31u8.hash(&mut hasher);
    }
    format!("{prefix}{:016x}", hasher.finish())
}

fn truncate_chars(value: &str, max: usize) -> String {
    value.chars().take(max).collect()
}

pub fn clean_text(value: &str, max: usize) -> String {
    let mut buffer = String::with_capacity(value.len().min(max * 2));
    let mut newline_run = 0usize;
    for character in value.chars() {
        if character == '\n' {
            newline_run += 1;
            if newline_run <= 2 {
                buffer.push('\n');
            }
            continue;
        }
        if character.is_control() {
            continue;
        }
        newline_run = 0;
        if character.is_whitespace() {
            buffer.push(' ');
        } else {
            buffer.push(character);
        }
    }
    let lines = buffer
        .split('\n')
        .map(|line| line.split_whitespace().collect::<Vec<&str>>().join(" "))
        .collect::<Vec<String>>();
    let joined = lines.join("\n").trim().to_string();
    truncate_chars(&joined, max)
}

pub fn excerpt(value: &str) -> String {
    let flat = value.split_whitespace().collect::<Vec<&str>>().join(" ");
    truncate_chars(&flat, EXCERPT_MAX)
}

fn validate_content_id(value: &str) -> ApiResult<String> {
    let id = value.trim();
    let valid = id.len() >= 8
        && id.len() <= 40
        && id
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || character == '-' || character == '_');
    if valid {
        Ok(id.to_string())
    } else {
        Err(ApiError::bad_request("invalid_id", "content id is not valid"))
    }
}

fn validate_choice<'a>(value: &'a str, allowed: &[&str], label: &str) -> ApiResult<&'a str> {
    if allowed.contains(&value) {
        Ok(value)
    } else {
        Err(ApiError::bad_request("invalid_field", format!("{label} is not supported")))
    }
}

fn clamp_limit(requested: Option<u32>) -> u32 {
    requested.unwrap_or(PAGE_DEFAULT).clamp(1, PAGE_MAX)
}

fn validate_cursor(value: Option<&str>) -> ApiResult<Option<String>> {
    let raw = value.unwrap_or_default().trim();
    if raw.is_empty() {
        return Ok(None);
    }
    let valid = raw.len() <= 180
        && raw.chars().all(|character| {
            character.is_ascii_alphanumeric()
                || matches!(character, '-' | '_' | ':' | '|')
        });
    if valid {
        Ok(Some(raw.to_string()))
    } else {
        Err(ApiError::bad_request("invalid_request", "cursor is not valid"))
    }
}

fn digits_cursor(value: Option<&str>) -> ApiResult<Option<String>> {
    match validate_cursor(value)? {
        None => Ok(None),
        Some(cursor) => {
            if cursor.len() == 13 && cursor.chars().all(|character| character.is_ascii_digit()) {
                Ok(Some(cursor))
            } else {
                Err(ApiError::bad_request(
                    "invalid_request",
                    "cursor does not match this feed",
                ))
            }
        }
    }
}

fn reverse_part(key: &str) -> String {
    key.rsplit('|').next().unwrap_or_default().to_string()
}

fn quoted(value: &str) -> String {
    format!("\"{value}\"")
}

fn range_end(prefix: &str) -> String {
    format!("{prefix}\u{f8ff}")
}

pub fn cursor_matches(value: Option<&str>, prefix: &str) -> ApiResult<Option<String>> {
    match validate_cursor(value)? {
        None => Ok(None),
        Some(cursor) => match cursor.strip_prefix(prefix) {
            Some(tail) if tail.len() == 13 && tail.chars().all(|character| character.is_ascii_digit()) => {
                Ok(Some(cursor))
            }
            _ => Err(ApiError::bad_request(
                "invalid_request",
                "cursor does not match this feed",
            )),
        },
    }
}

fn page_wanted(limit: u32, cursor: &Option<String>) -> u32 {
    limit.saturating_add(if cursor.is_some() { 2 } else { 1 })
}

fn order_key(context_key: &str, created_at: u64) -> String {
    format!("{context_key}|{:013}", REVERSE_BASE.saturating_sub(created_at))
}

fn type_key(context_key: &str, kind: &str, created_at: u64) -> String {
    format!(
        "{context_key}|{kind}|{:013}",
        REVERSE_BASE.saturating_sub(created_at)
    )
}

fn author_key(author_uid: &str, created_at: u64) -> String {
    format!(
        "{author_uid}|{:013}",
        REVERSE_BASE.saturating_sub(created_at)
    )
}

pub fn feed_keys(
    context: &str,
    comic_id: Option<&str>,
    chapter_id: Option<&str>,
    kind: &str,
    author_uid: &str,
    created_at: u64,
) -> ApiResult<(String, String, String)> {
    let (context_key, _, _) = context_key_of(context, comic_id, chapter_id)?;
    Ok((
        order_key(&context_key, created_at),
        type_key(&context_key, kind, created_at),
        author_key(author_uid, created_at),
    ))
}

fn context_key_of(
    context: &str,
    comic_id: Option<&str>,
    chapter_id: Option<&str>,
) -> ApiResult<(String, Option<String>, Option<String>)> {
    match context {
        "community" => {
            let comic = match comic_id.map(str::trim).filter(|value| !value.is_empty()) {
                Some(value) => Some(identifier_of(value)?),
                None => None,
            };
            Ok(("community".to_string(), comic, None))
        }
        "comic" => {
            let comic = identifier_of(comic_id.unwrap_or_default())?;
            Ok((format!("comic:{comic}"), Some(comic), None))
        }
        "chapter" => {
            let comic = identifier_of(comic_id.unwrap_or_default())?;
            let chapter = identifier_of(chapter_id.unwrap_or_default())?;
            Ok((format!("chapter:{comic}:{chapter}"), Some(comic), Some(chapter)))
        }
        _ => Err(ApiError::bad_request("invalid_field", "context is not supported")),
    }
}

pub fn thread_link(
    context: &str,
    comic_id: Option<&str>,
    chapter_id: Option<&str>,
    id: &str,
) -> String {
    match context {
        "comic" => format!("/comic/{}", comic_id.unwrap_or_default()),
        "chapter" => format!(
            "/read/{}/{}",
            comic_id.unwrap_or_default(),
            chapter_id.unwrap_or_default()
        ),
        _ => format!("/community/{id}"),
    }
}

fn keyed_items(value: &Value) -> Vec<(String, Value)> {
    value
        .as_object()
        .map(|map| map.iter().map(|(key, item)| (key.clone(), item.clone())).collect())
        .unwrap_or_default()
}

fn text(value: &Value, key: &str) -> String {
    value
        .get(key)
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string()
}

fn status_of(value: &Value) -> String {
    let status = text(value, "status");
    if CONTENT_STATUSES.contains(&status.as_str()) {
        status
    } else {
        "published".to_string()
    }
}

async fn viewer_uid(headers: &HeaderMap) -> ApiResult<Option<String>> {
    let authorization = headers
        .get("authorization")
        .and_then(|value| value.to_str().ok());
    Ok(match verify_request(authorization).await {
        Ok(Some(claims)) => Some(claims.sub),
        _ => None,
    })
}

async fn author_snapshot(session: &Session) -> ApiResult<(String, String, String)> {
    let profile = load_or_bootstrap(session).await?;
    Ok((
        text(&profile, "displayName"),
        text(&profile, "username"),
        text(&profile, "avatarUrl"),
    ))
}

fn author_payload(node: &Value) -> Value {
    json!({
        "username": node.get("authorUsername").and_then(Value::as_str).unwrap_or_default(),
        "display_name": node.get("authorName").and_then(Value::as_str).unwrap_or_default(),
        "avatar_url": node.get("authorAvatar").and_then(Value::as_str).unwrap_or_default()
    })
}

pub fn discussion_payload(node: &Value, id: &str, viewer: Option<&str>) -> Value {
    let author_uid = node.get("authorUid").and_then(Value::as_str);
    let comic = node.get("comic").filter(|value| value.is_object()).cloned();
    json!({
        "id": id,
        "type": text(node, "type"),
        "context": text(node, "context"),
        "comic_id": node.get("comicId").and_then(Value::as_str),
        "chapter_id": node.get("chapterId").and_then(Value::as_str),
        "comic": comic,
        "title": node.get("title").and_then(Value::as_str).unwrap_or_default(),
        "body": node.get("body").and_then(Value::as_str).unwrap_or_default(),
        "spoiler": node.get("spoiler").and_then(Value::as_bool).unwrap_or(false),
        "status": status_of(node),
        "author": author_payload(node),
        "created_at": node.get("createdAt").and_then(Value::as_u64),
        "updated_at": node.get("updatedAt").and_then(Value::as_u64),
        "edited": node.get("editedAt").and_then(Value::as_u64).is_some(),
        "edited_at": node.get("editedAt").and_then(Value::as_u64),
        "reply_count": node.get("replyCount").and_then(Value::as_u64).unwrap_or(0),
        "mine": viewer.is_some() && viewer == author_uid
    })
}

pub fn reply_payload(node: &Value, id: &str, viewer: Option<&str>) -> Value {
    let author_uid = node.get("authorUid").and_then(Value::as_str);
    let reply_to = node
        .get("replyTo")
        .filter(|value| value.is_object())
        .map(|value| {
            json!({
                "id": value.get("id").and_then(Value::as_str).unwrap_or_default(),
                "display_name": value
                    .get("display_name")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
            })
        });
    json!({
        "id": id,
        "body": node.get("body").and_then(Value::as_str).unwrap_or_default(),
        "spoiler": node.get("spoiler").and_then(Value::as_bool).unwrap_or(false),
        "status": status_of(node),
        "author": author_payload(node),
        "reply_to": reply_to,
        "created_at": node.get("createdAt").and_then(Value::as_u64),
        "updated_at": node.get("updatedAt").and_then(Value::as_u64),
        "edited": node.get("editedAt").and_then(Value::as_u64).is_some(),
        "edited_at": node.get("editedAt").and_then(Value::as_u64),
        "mine": viewer.is_some() && viewer == author_uid
    })
}

pub async fn load_discussion(id: &str) -> ApiResult<(String, Value)> {
    let cleaned = validate_content_id(id)?;
    let node = rtdb::get(&format!("discussions/{cleaned}"))
        .await?;
    if !node.is_object() {
        return Err(ApiError::not_found("discussion not found"));
    }
    Ok((cleaned, node))
}

pub async fn load_reply(discussion_id: &str, reply_id: &str) -> ApiResult<(String, Value)> {
    let cleaned = validate_content_id(reply_id)?;
    let node = rtdb::get(&format!("replies/{discussion_id}/{cleaned}")).await?;
    if !node.is_object() {
        return Err(ApiError::not_found("reply not found"));
    }
    Ok((cleaned, node))
}

fn require_author(node: &Value, viewer: Option<&str>) -> ApiResult<()> {
    let author = node.get("authorUid").and_then(Value::as_str);
    match (viewer, author) {
        (Some(uid), Some(owner)) if uid == owner => Ok(()),
        _ => Err(ApiError::forbidden("you can only change your own content")),
    }
}

async fn recount_replies(discussion_id: &str) -> ApiResult<u64> {
    let value = rtdb::get(&format!("replies/{discussion_id}"))
        .await
        .unwrap_or(Value::Null);
    let visible = keyed_items(&value)
        .iter()
        .filter(|(_, item)| status_of(item) == "published")
        .count() as u64;
    rtdb::put(&format!("discussions/{discussion_id}/replyCount"), &json!(visible)).await?;
    Ok(visible)
}

pub async fn bump_reply_count(discussion_id: &str, delta: i64) -> ApiResult<u64> {
    let path = format!("discussions/{discussion_id}/replyCount");
    for _ in 0..CAS_ATTEMPTS {
        let read = match rtdb::get_with_etag(&path).await {
            Ok(read) => read,
            Err(_) => return recount_replies(discussion_id).await,
        };
        let current = read.value.as_u64().unwrap_or(0);
        let next = if delta >= 0 {
            current.saturating_add(delta.unsigned_abs())
        } else {
            current.saturating_sub(delta.unsigned_abs())
        };
        match rtdb::put_if_match(&path, &json!(next), &read.etag).await? {
            CasResult::Applied => return Ok(next),
            CasResult::Conflict => continue,
        }
    }
    recount_replies(discussion_id).await
}

async fn reject_duplicate(uid: &str, scope: &str, body: &str) -> ApiResult<()> {
    let path = format!("internal/dedup/{uid}/{scope}");
    let key = digest_id("", &[body]);
    let now = now_millis();
    let existing = rtdb::get(&path).await.unwrap_or(Value::Null);
    let mut kept = Map::new();
    if let Some(entries) = existing.as_object() {
        for (entry_key, entry) in entries {
            if let Some(at) = entry.as_u64() {
                if now.saturating_sub(at) < DEDUP_WINDOW {
                    kept.insert(entry_key.clone(), json!(at));
                }
            }
        }
    }
    if kept.contains_key(&key) {
        return Err(ApiError::conflict(
            "duplicate_content",
            "You already posted this exact content.",
        ));
    }
    kept.insert(key, json!(now));
    rtdb::put(&path, &Value::Object(kept)).await
}

pub async fn notify_user(
    uid: &str,
    id: &str,
    kind: &str,
    body: &str,
    link: Option<&str>,
) -> ApiResult<()> {
    let entry = json!({
        "kind": kind,
        "body": clean_text(body, 300),
        "link": link,
        "createdAt": now_millis(),
        "read": false
    });
    write_notification(uid, id, &entry).await?;
    prune_notifications(uid).await
}

pub async fn list_discussions(
    headers: HeaderMap,
    Query(query): Query<FeedQuery>,
) -> ApiResult<Json<Value>> {
    let viewer = viewer_uid(&headers).await?;
    let context = validate_choice(
        query.context.as_deref().unwrap_or("community"),
        &DISCUSSION_CONTEXTS,
        "context",
    )?
    .to_string();
    let (context_key, comic_id, chapter_id) =
        context_key_of(&context, query.comic_id.as_deref(), query.chapter_id.as_deref())?;
    let kind = match query.kind.as_deref().map(str::trim).filter(|value| !value.is_empty()) {
        Some(value) => Some(validate_choice(value, &DISCUSSION_TYPES, "content type")?.to_string()),
        None => None,
    };
    if let Some(value) = kind.as_deref() {
        let allowed = match (context.as_str(), value) {
            ("community", "post") | ("community", "review") | ("community", "recommendation") => true,
            ("comic", "review") => true,
            ("chapter", "post") => true,
            _ => false,
        };
        if !allowed {
            return Err(ApiError::bad_request(
                "invalid_request",
                "this content type is not available in the selected context",
            ));
        }
    }
    let limit = clamp_limit(query.limit);
    let index = if kind.is_some() { "typeKey" } else { "orderKey" };
    let prefix = match kind.as_deref() {
        Some(value) => format!("{context_key}|{value}|"),
        None => format!("{context_key}|"),
    };
    let cursor = cursor_matches(query.cursor.as_deref(), &prefix)?;
    let start = cursor.clone().unwrap_or_else(|| prefix.clone());
    let wanted = page_wanted(limit, &cursor);
    let wanted_text = wanted.to_string();
    let start_text = quoted(&start);
    let end_text = quoted(&range_end(&prefix));
    let value = rtdb::get_with(
        "discussions",
        &[
            ("orderBy", &quoted(index)),
            ("startAt", &start_text),
            ("endAt", &end_text),
            ("limitToFirst", &wanted_text),
        ],
    )
    .await?;
    let mut items = keyed_items(&value);
    items.sort_by(|left, right| text(&left.1, index).cmp(&text(&right.1, index)));
    let eligible: Vec<(String, Value)> = items
        .into_iter()
        .filter(|(_, node)| {
            let key = text(&node, index);
            !key.is_empty()
                && cursor.as_deref() != Some(key.as_str())
                && status_of(node) == "published"
        })
        .collect();
    let has_more = eligible.len() > limit as usize;
    let page: Vec<Value> = eligible
        .iter()
        .take(limit as usize)
        .map(|(id, node)| discussion_payload(node, id, viewer.as_deref()))
        .collect();
    let next_cursor = if has_more {
        eligible
            .get(limit as usize - 1)
            .map(|(_, node)| text(&node, index))
    } else {
        None
    };
    Ok(Json(json!({
        "data": page,
        "count": page.len(),
        "next_cursor": next_cursor,
        "context": context,
        "type": kind,
        "comic_id": comic_id,
        "chapter_id": chapter_id
    })))
}

pub async fn create_discussion(
    headers: HeaderMap,
    Json(body): Json<DiscussionBody>,
) -> ApiResult<Json<Value>> {
    let session = require_session(&headers).await?;
    limiter::acquire_at(
        &format!("internal/limiter/post/{}", session.uid),
        POST_RATE,
        "Too many posts. Try again in a minute.",
    )
    .await?;
    let kind = validate_choice(
        body.kind.as_deref().unwrap_or_default(),
        &DISCUSSION_TYPES,
        "content type",
    )?
    .to_string();
    let context = validate_choice(
        body.context.as_deref().unwrap_or("community"),
        &DISCUSSION_CONTEXTS,
        "context",
    )?
    .to_string();
    let allowed = match (context.as_str(), kind.as_str()) {
        ("community", "post") | ("community", "review") | ("community", "recommendation") => true,
        ("comic", "review") => true,
        ("chapter", "post") => true,
        _ => false,
    };
    if !allowed {
        return Err(ApiError::bad_request(
            "invalid_request",
            "this content type is not available in the selected context",
        ));
    }
    let (context_key, comic_id, chapter_id) =
        context_key_of(&context, body.comic_id.as_deref(), body.chapter_id.as_deref())?;
    let spoiler = body.spoiler.unwrap_or(false);
    let title = if kind == "recommendation" {
        String::new()
    } else {
        clean_text(body.title.as_deref().unwrap_or_default(), TITLE_MAX)
    };
    let body_limit = if kind == "recommendation" { NOTE_MAX } else { BODY_MAX };
    let content = clean_text(body.body.as_deref().unwrap_or_default(), body_limit);
    if kind == "recommendation" {
        if content.len() > NOTE_MAX {
            return Err(ApiError::bad_request(
                "invalid_field",
                format!("keep the note under {NOTE_MAX} characters"),
            ));
        }
    } else if content.chars().count() < BODY_MIN {
        return Err(ApiError::bad_request(
            "invalid_field",
            format!("write at least {BODY_MIN} characters"),
        ));
    }
    let recommendation = kind == "recommendation";
    if recommendation && comic_id.is_none() {
        return Err(ApiError::bad_request(
            "invalid_field",
            "choose a comic from the Adivo catalog",
        ));
    }
    let mut comic = None;
    if let Some(reference) = comic_id.clone() {
        let detail = detail_payload(&reference).await?;
        let poster = detail.as_ref().and_then(|item| {
            item.poster
                .as_deref()
                .map(str::trim)
                .filter(|value| value.starts_with("https://") && value.len() <= 2000)
                .map(str::to_string)
        });
        match (detail, poster) {
            (Some(item), Some(poster)) => {
                comic = Some(json!({
                    "id": item.id,
                    "title": item.title,
                    "poster": poster,
                    "kind": item.kind,
                    "status": item.status,
                    "latest_chapter": item.latest_chapter
                }));
            }
            (Some(_), None) if recommendation => {
                return Err(ApiError::bad_request(
                    "unsupported_comic",
                    "that comic has no poster to show",
                ));
            }
            (None, _) if recommendation => {
                return Err(ApiError::bad_request(
                    "unsupported_comic",
                    "that comic is not in the Adivo catalog",
                ));
            }
            _ => {}
        }
    }
    reject_duplicate(&session.uid, "post", &content).await?;
    let (name, username, avatar) = author_snapshot(&session).await?;
    let id = push_id("d");
    let created = now_millis();
    let keys = feed_keys(
        &context,
        comic_id.as_deref(),
        chapter_id.as_deref(),
        &kind,
        &session.uid,
        created,
    )?;
    let node = json!({
        "type": kind,
        "context": context,
        "contextKey": context_key,
        "comicId": comic_id,
        "chapterId": chapter_id,
        "comic": comic,
        "title": title,
        "body": content,
        "spoiler": spoiler,
        "authorUid": session.uid,
        "authorName": name,
        "authorUsername": username,
        "authorAvatar": avatar,
        "status": "published",
        "createdAt": created,
        "updatedAt": created,
        "replyCount": 0,
        "orderKey": keys.0,
        "typeKey": keys.1,
        "authorKey": keys.2
    });
    rtdb::put(&format!("discussions/{id}"), &node).await?;
    Ok(Json(json!({
        "data": discussion_payload(&node, &id, Some(&session.uid))
    })))
}

pub async fn get_discussion(headers: HeaderMap, Path(id): Path<String>) -> ApiResult<Json<Value>> {
    let viewer = viewer_uid(&headers).await?;
    let (id, node) = load_discussion(&id).await?;
    let author = node.get("authorUid").and_then(Value::as_str);
    if status_of(&node) != "published" && viewer.as_deref() != author {
        return Err(ApiError::not_found("discussion not found"));
    }
    Ok(Json(json!({
        "data": discussion_payload(&node, &id, viewer.as_deref())
    })))
}

pub async fn update_discussion(
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(body): Json<EditBody>,
) -> ApiResult<Json<Value>> {
    let session = require_session(&headers).await?;
    limiter::acquire_at(
        &format!("internal/limiter/edit/{}", session.uid),
        EDIT_RATE,
        "Too many edits. Try again in a minute.",
    )
    .await?;
    let (id, node) = load_discussion(&id).await?;
    require_author(&node, Some(&session.uid))?;
    let status = status_of(&node);
    if status != "published" {
        return Err(ApiError::conflict(
            "invalid_target",
            "this content can no longer be edited",
        ));
    }
    let kind = text(&node, "type");
    let title = if kind == "recommendation" {
        text(&node, "title")
    } else {
        clean_text(
            body.title.as_deref().unwrap_or(&text(&node, "title")),
            TITLE_MAX,
        )
    };
    let limit = if kind == "recommendation" { NOTE_MAX } else { BODY_MAX };
    let content = clean_text(body.body.as_deref().unwrap_or(&text(&node, "body")), limit);
    if kind != "recommendation" && content.chars().count() < BODY_MIN {
        return Err(ApiError::bad_request(
            "invalid_field",
            format!("write at least {BODY_MIN} characters"),
        ));
    }
    let spoiler = body.spoiler.unwrap_or_else(|| {
        node.get("spoiler").and_then(Value::as_bool).unwrap_or(false)
    });
    let now = now_millis();
    let mut updated = node.clone();
    if let Some(object) = updated.as_object_mut() {
        object.insert("title".to_string(), json!(title));
        object.insert("body".to_string(), json!(content));
        object.insert("spoiler".to_string(), json!(spoiler));
        object.insert("updatedAt".to_string(), json!(now));
        object.insert("editedAt".to_string(), json!(now));
    }
    rtdb::put(&format!("discussions/{id}"), &updated).await?;
    Ok(Json(json!({
        "data": discussion_payload(&updated, &id, Some(&session.uid))
    })))
}

pub async fn delete_discussion(
    headers: HeaderMap,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    let session = require_session(&headers).await?;
    limiter::acquire_at(
        &format!("internal/limiter/edit/{}", session.uid),
        EDIT_RATE,
        "Too many changes. Try again in a minute.",
    )
    .await?;
    let (id, node) = load_discussion(&id).await?;
    require_author(&node, Some(&session.uid))?;
    if status_of(&node) == "deleted" {
        return Ok(Json(json!({ "data": { "id": id, "deleted": false } })));
    }
    let now = now_millis();
    let mut updated = node.clone();
    if let Some(object) = updated.as_object_mut() {
        object.insert("status".to_string(), json!("deleted"));
        object.insert("title".to_string(), json!(""));
        object.insert("body".to_string(), json!(""));
        object.insert("spoiler".to_string(), json!(false));
        object.insert("updatedAt".to_string(), json!(now));
        object.insert("editedAt".to_string(), json!(now));
        object.remove("orderKey");
        object.remove("typeKey");
        object.remove("authorKey");
        object.remove("comic");
    }
    rtdb::put(&format!("discussions/{id}"), &updated).await?;
    Ok(Json(json!({ "data": { "id": id, "deleted": true } })))
}

pub async fn list_replies(
    headers: HeaderMap,
    Path(id): Path<String>,
    Query(query): Query<PageQuery>,
) -> ApiResult<Json<Value>> {
    let viewer = viewer_uid(&headers).await?;
    let (id, parent) = load_discussion(&id).await?;
    let author = parent.get("authorUid").and_then(Value::as_str);
    if status_of(&parent) != "published" && viewer.as_deref() != author {
        return Err(ApiError::not_found("discussion not found"));
    }
    let limit = clamp_limit(query.limit);
    let cursor = validate_cursor(query.cursor.as_deref())?
        .and_then(|value| value.parse::<u64>().ok());
    let wanted = limit.saturating_add(1);
    let wanted_text = wanted.to_string();
    let start = cursor.map(|value| value.to_string()).unwrap_or_else(|| "0".to_string());
    let params = [
        ("orderBy", "\"createdAt\""),
        ("limitToFirst", wanted_text.as_str()),
        ("startAt", start.as_str()),
    ];
    let value = rtdb::get_with(&format!("replies/{id}"), &params).await?;
    let mut items = keyed_items(&value);
    items.sort_by(|left, right| {
        let left_at = left.1.get("createdAt").and_then(Value::as_u64).unwrap_or(0);
        let right_at = right.1.get("createdAt").and_then(Value::as_u64).unwrap_or(0);
        left_at.cmp(&right_at).then_with(|| left.0.cmp(&right.0))
    });
    let eligible: Vec<(String, Value)> = items
        .into_iter()
        .filter(|(_, node)| {
            let created = node.get("createdAt").and_then(Value::as_u64).unwrap_or(0);
            let hidden = status_of(node) != "published"
                && viewer.as_deref() != node.get("authorUid").and_then(Value::as_str);
            !hidden && cursor.map(|value| created > value).unwrap_or(true)
        })
        .collect();
    let has_more = eligible.len() > limit as usize;
    let page: Vec<Value> = eligible
        .iter()
        .take(limit as usize)
        .map(|(reply_id, node)| reply_payload(node, reply_id, viewer.as_deref()))
        .collect();
    let next_cursor = if has_more {
        eligible
            .get(limit as usize - 1)
            .and_then(|(_, node)| node.get("createdAt"))
            .and_then(Value::as_u64)
            .map(|value| value.to_string())
    } else {
        None
    };
    Ok(Json(json!({
        "data": page,
        "count": page.len(),
        "next_cursor": next_cursor,
        "reply_count": parent.get("replyCount").and_then(Value::as_u64).unwrap_or(0)
    })))
}

pub async fn create_reply(
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(body): Json<ReplyBody>,
) -> ApiResult<Json<Value>> {
    let session = require_session(&headers).await?;
    limiter::acquire_at(
        &format!("internal/limiter/reply/{}", session.uid),
        REPLY_RATE,
        "Too many replies. Try again in a minute.",
    )
    .await?;
    let (id, parent) = load_discussion(&id).await?;
    if status_of(&parent) != "published" {
        return Err(ApiError::conflict(
            "invalid_target",
            "this thread is closed for replies",
        ));
    }
    let content = clean_text(body.body.as_deref().unwrap_or_default(), REPLY_MAX);
    if content.is_empty() {
        return Err(ApiError::bad_request("invalid_field", "write a reply first"));
    }
    let spoiler = body.spoiler.unwrap_or(false);
    let reply_to = match body.reply_to.as_deref().map(str::trim).filter(|value| !value.is_empty()) {
        None => None,
        Some(candidate) => {
            let (reply_id, target) = load_reply(&id, candidate).await?;
            Some(json!({
                "id": reply_id,
                "display_name": target.get("authorName").and_then(Value::as_str).unwrap_or_default(),
                "uid": target.get("authorUid").and_then(Value::as_str).unwrap_or_default()
            }))
        }
    };
    reject_duplicate(&session.uid, "reply", &content).await?;
    let (name, username, avatar) = author_snapshot(&session).await?;
    let reply_id = push_id("r");
    let created = now_millis();
    let node = json!({
        "parentId": id,
        "contextKey": text(&parent, "contextKey"),
        "body": content,
        "spoiler": spoiler,
        "replyTo": reply_to.clone(),
        "authorUid": session.uid,
        "authorName": name,
        "authorUsername": username,
        "authorAvatar": avatar,
        "status": "published",
        "createdAt": created,
        "updatedAt": created
    });
    rtdb::put(&format!("replies/{id}/{reply_id}"), &node).await?;
    let reply_count = bump_reply_count(&id, 1).await.unwrap_or(0);
    let context = text(&parent, "context");
    let comic_id = parent.get("comicId").and_then(Value::as_str);
    let chapter_id = parent.get("chapterId").and_then(Value::as_str);
    let link = thread_link(&context, comic_id, chapter_id, &id);
    let parent_author = parent.get("authorUid").and_then(Value::as_str).unwrap_or_default();
    let kind_label = match text(&parent, "type").as_str() {
        "review" => "review",
        "recommendation" => "recommendation",
        _ => "post",
    };
    if !parent_author.is_empty() && parent_author != session.uid {
        let _ = notify_user(
            parent_author,
            &format!("reply-{reply_id}"),
            "reply",
            &format!("{username} replied to your {kind_label}"),
            Some(&link),
        )
        .await;
    }
    if let Some(target) = reply_to.as_ref() {
        let target_uid = target.get("uid").and_then(Value::as_str).unwrap_or_default();
        if !target_uid.is_empty() && target_uid != session.uid && target_uid != parent_author {
            let _ = notify_user(
                target_uid,
                &digest_id("reply-", &[reply_id.as_str(), target_uid]),
                "reply",
                &format!("{username} replied to you"),
                Some(&link),
            )
            .await;
        }
    }
    let mut payload = reply_payload(&node, &reply_id, Some(&session.uid));
    if let Some(object) = payload.as_object_mut() {
        object.insert("reply_count".to_string(), json!(reply_count));
    }
    Ok(Json(json!({ "data": payload })))
}

pub async fn update_reply(
    headers: HeaderMap,
    Path((id, reply_id)): Path<(String, String)>,
    Json(body): Json<EditBody>,
) -> ApiResult<Json<Value>> {
    let session = require_session(&headers).await?;
    limiter::acquire_at(
        &format!("internal/limiter/edit/{}", session.uid),
        EDIT_RATE,
        "Too many edits. Try again in a minute.",
    )
    .await?;
    let (id, _) = load_discussion(&id).await?;
    let (reply_id, node) = load_reply(&id, &reply_id).await?;
    require_author(&node, Some(&session.uid))?;
    if status_of(&node) != "published" {
        return Err(ApiError::conflict(
            "invalid_target",
            "this reply can no longer be edited",
        ));
    }
    if body.title.is_some() {
        return Err(ApiError::bad_request("invalid_field", "replies have no title"));
    }
    let content = clean_text(body.body.as_deref().unwrap_or(&text(&node, "body")), REPLY_MAX);
    if content.is_empty() {
        return Err(ApiError::bad_request("invalid_field", "write a reply first"));
    }
    let spoiler = body
        .spoiler
        .unwrap_or_else(|| node.get("spoiler").and_then(Value::as_bool).unwrap_or(false));
    let now = now_millis();
    let mut updated = node.clone();
    if let Some(object) = updated.as_object_mut() {
        object.insert("body".to_string(), json!(content));
        object.insert("spoiler".to_string(), json!(spoiler));
        object.insert("updatedAt".to_string(), json!(now));
        object.insert("editedAt".to_string(), json!(now));
    }
    rtdb::put(&format!("replies/{id}/{reply_id}"), &updated).await?;
    Ok(Json(json!({
        "data": reply_payload(&updated, &reply_id, Some(&session.uid))
    })))
}

pub async fn delete_reply(
    headers: HeaderMap,
    Path((id, reply_id)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    let session = require_session(&headers).await?;
    limiter::acquire_at(
        &format!("internal/limiter/edit/{}", session.uid),
        EDIT_RATE,
        "Too many changes. Try again in a minute.",
    )
    .await?;
    let (id, _) = load_discussion(&id).await?;
    let (reply_id, node) = load_reply(&id, &reply_id).await?;
    require_author(&node, Some(&session.uid))?;
    if status_of(&node) == "deleted" {
        return Ok(Json(json!({ "data": { "id": reply_id, "deleted": false } })));
    }
    let now = now_millis();
    let mut updated = node.clone();
    if let Some(object) = updated.as_object_mut() {
        object.insert("status".to_string(), json!("deleted"));
        object.insert("body".to_string(), json!(""));
        object.insert("spoiler".to_string(), json!(false));
        object.insert("updatedAt".to_string(), json!(now));
        object.insert("editedAt".to_string(), json!(now));
        object.remove("replyTo");
    }
    rtdb::put(&format!("replies/{id}/{reply_id}"), &updated).await?;
    let reply_count = bump_reply_count(&id, -1).await.unwrap_or(0);
    Ok(Json(json!({
        "data": { "id": reply_id, "deleted": true, "reply_count": reply_count }
    })))
}

pub fn status_order(status: &str, at: u64) -> String {
    format!("{status}|{:013}", REVERSE_BASE.saturating_sub(at))
}

pub async fn create_report(
    headers: HeaderMap,
    Json(body): Json<ReportBody>,
) -> ApiResult<Json<Value>> {
    let session = require_session(&headers).await?;
    limiter::acquire_at(
        &format!("internal/limiter/report/{}", session.uid),
        REPORT_RATE,
        "Too many reports. Try again in a minute.",
    )
    .await?;
    let target_type = validate_choice(
        body.target_type.as_deref().unwrap_or_default(),
        &["discussion", "reply"],
        "report target",
    )?
    .to_string();
    let reason = validate_choice(
        body.reason.as_deref().unwrap_or_default(),
        &REPORT_REASONS,
        "reason",
    )?
    .to_string();
    let detail = clean_text(body.detail.as_deref().unwrap_or_default(), REPORT_DETAIL_MAX);
    let target_id = validate_content_id(body.target_id.as_deref().unwrap_or_default())?;
    let (discussion_id, discussion_node, target_node) = if target_type == "discussion" {
        let (id, node) = load_discussion(&target_id).await?;
        (id, node.clone(), node)
    } else {
        let parent = validate_content_id(body.parent_id.as_deref().unwrap_or_default())?;
        let (parent, parent_node) = load_discussion(&parent).await?;
        let (_, reply_node) = load_reply(&parent, &target_id).await?;
        (parent, parent_node, reply_node)
    };
    if status_of(&target_node) != "published" {
        return Err(ApiError::conflict(
            "invalid_target",
            "that content is already hidden",
        ));
    }
    let author_uid = target_node
        .get("authorUid")
        .and_then(Value::as_str)
        .unwrap_or_default();
    if author_uid.is_empty() || author_uid == session.uid {
        return Err(ApiError::bad_request(
            "invalid_target",
            "you cannot report your own content",
        ));
    }
    let key = digest_id("x", &[&session.uid, &target_type, &target_id]);
    let path = format!("internal/reports/{key}");
    let existing = rtdb::get(&path).await.unwrap_or(Value::Null);
    if existing.is_object() && text(&existing, "status") == "open" {
        return Ok(Json(json!({
            "data": { "id": key, "status": "open", "applied": false }
        })));
    }
    let (name, username, _) = author_snapshot(&session).await?;
    let now = now_millis();
    let context = text(&discussion_node, "context");
    let comic_id = discussion_node.get("comicId").and_then(Value::as_str);
    let chapter_id = discussion_node.get("chapterId").and_then(Value::as_str);
    let previous = if existing.is_object() {
        Some(text(&existing, "status"))
    } else {
        None
    };
    let content_type = if target_type == "reply" {
        "reply".to_string()
    } else {
        text(&target_node, "type")
    };
    let report = json!({
        "targetType": target_type,
        "targetId": target_id,
        "discussionId": discussion_id,
        "contentType": content_type,
        "contentTitle": text(&target_node, "title"),
        "excerpt": excerpt(target_node.get("body").and_then(Value::as_str).unwrap_or_default()),
        "contentSpoiler": target_node.get("spoiler").and_then(Value::as_bool).unwrap_or(false),
        "contextKey": text(&discussion_node, "contextKey"),
        "authorUid": author_uid,
        "authorName": text(&target_node, "authorName"),
        "authorUsername": text(&target_node, "authorUsername"),
        "reporterUid": session.uid,
        "reporterName": name,
        "reporterUsername": username,
        "reason": reason,
        "detail": detail,
        "status": "open",
        "previousStatus": previous,
        "createdAt": now,
        "updatedAt": now,
        "statusOrder": status_order("open", now),
        "link": thread_link(&context, comic_id, chapter_id, &discussion_id)
    });
    rtdb::put(&path, &report).await?;
    Ok(Json(json!({
        "data": { "id": key, "status": "open", "applied": true }
    })))
}

pub async fn profile_posts(
    headers: HeaderMap,
    Path(username): Path<String>,
    Query(query): Query<PageQuery>,
) -> ApiResult<Json<Value>> {
    let viewer = viewer_uid(&headers).await?;
    let (uid, _) = resolve_username(&username).await?;
    let limit = clamp_limit(query.limit);
    let prefix = format!("{uid}|");
    let cursor = digits_cursor(query.cursor.as_deref())?;
    let start = match cursor.as_deref() {
        Some(value) => format!("{prefix}{value}"),
        None => prefix.clone(),
    };
    let wanted = page_wanted(limit, &cursor);
    let wanted_text = wanted.to_string();
    let start_text = quoted(&start);
    let end_text = quoted(&range_end(&prefix));
    let value = rtdb::get_with(
        "discussions",
        &[
            ("orderBy", "\"authorKey\""),
            ("startAt", &start_text),
            ("endAt", &end_text),
            ("limitToFirst", &wanted_text),
        ],
    )
    .await?;
    let mut items = keyed_items(&value);
    items.sort_by(|left, right| text(&left.1, "authorKey").cmp(&text(&right.1, "authorKey")));
    let eligible: Vec<(String, Value)> = items
        .into_iter()
        .filter(|(_, node)| {
            let key = text(&node, "authorKey");
            !key.is_empty()
                && cursor.as_deref() != Some(reverse_part(&key).as_str())
                && status_of(node) == "published"
        })
        .collect();
    let has_more = eligible.len() > limit as usize;
    let page: Vec<Value> = eligible
        .iter()
        .take(limit as usize)
        .map(|(id, node)| discussion_payload(node, id, viewer.as_deref()))
        .collect();
    let next_cursor = if has_more {
        eligible
            .get(limit as usize - 1)
            .map(|(_, node)| reverse_part(&text(&node, "authorKey")))
    } else {
        None
    };
    Ok(Json(json!({
        "data": page,
        "count": page.len(),
        "next_cursor": next_cursor
    })))
}
