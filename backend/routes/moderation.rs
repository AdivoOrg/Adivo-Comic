use crate::clock::now_millis;
use crate::errors::{ApiError, ApiResult};
use crate::firebase::rtdb;
use crate::routes::admin::{count_keys, require_admin, write_audit};
use crate::routes::community::{
    clean_text, cursor_matches, discussion_payload, feed_keys, load_discussion, load_reply,
    notify_user, reply_payload, status_order, thread_link,
};
use axum::Json;
use axum::extract::{Path, Query};
use axum::http::HeaderMap;
use serde::Deserialize;
use serde_json::{Value, json};

const REPORT_STATUSES: [&str; 3] = ["open", "actioned", "dismissed"];
const MODERATION_STATUSES: [&str; 3] = ["published", "removed", "deleted"];
const NOTE_MAX: usize = 300;
const PAGE_DEFAULT: u32 = 20;
const PAGE_MAX: u32 = 50;
const REPORT_CAP: usize = 400;
const CONTEXTUAL_REPLIES: u32 = 100;
const SCAN_ROUNDS: usize = 6;

#[derive(Deserialize)]
pub struct ReportsQuery {
    pub status: Option<String>,
    #[serde(rename = "type")]
    pub target_type: Option<String>,
    pub limit: Option<u32>,
    pub cursor: Option<String>,
}

#[derive(Deserialize)]
pub struct ReportStatusBody {
    pub status: Option<String>,
    pub note: Option<String>,
}

#[derive(Deserialize)]
pub struct ModerationStatusBody {
    pub status: Option<String>,
}

#[derive(Deserialize)]
pub struct ModerationFeedQuery {
    pub context: Option<String>,
    pub comic_id: Option<String>,
    pub chapter_id: Option<String>,
    pub limit: Option<u32>,
    pub cursor: Option<String>,
}

fn clamp_limit(requested: Option<u32>) -> u32 {
    requested.unwrap_or(PAGE_DEFAULT).clamp(1, PAGE_MAX)
}

fn validate_report_id(value: &str) -> ApiResult<String> {
    let id = value.trim();
    let valid = id.len() >= 8
        && id.len() <= 40
        && id
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || character == '-' || character == '_');
    if valid {
        Ok(id.to_string())
    } else {
        Err(ApiError::bad_request("invalid_id", "report id is not valid"))
    }
}

fn text(value: &Value, key: &str) -> String {
    value
        .get(key)
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string()
}

fn keyed_items(value: &Value) -> Vec<(String, Value)> {
    value
        .as_object()
        .map(|map| map.iter().map(|(key, item)| (key.clone(), item.clone())).collect())
        .unwrap_or_default()
}

fn quoted(value: &str) -> String {
    format!("\"{value}\"")
}

fn range_end(prefix: &str) -> String {
    format!("{prefix}\u{f8ff}")
}

pub fn report_payload(node: &Value, id: &str) -> Value {
    json!({
        "id": id,
        "target_type": node.get("targetType").and_then(Value::as_str).unwrap_or_default(),
        "target_id": node.get("targetId").and_then(Value::as_str).unwrap_or_default(),
        "discussion_id": node.get("discussionId").and_then(Value::as_str).unwrap_or_default(),
        "content_type": node.get("contentType").and_then(Value::as_str).unwrap_or_default(),
        "content_title": node.get("contentTitle").and_then(Value::as_str).unwrap_or_default(),
        "excerpt": node.get("excerpt").and_then(Value::as_str).unwrap_or_default(),
        "content_spoiler": node.get("contentSpoiler").and_then(Value::as_bool).unwrap_or(false),
        "context_key": node.get("contextKey").and_then(Value::as_str).unwrap_or_default(),
        "author_uid": node.get("authorUid").and_then(Value::as_str),
        "author_name": node.get("authorName").and_then(Value::as_str).unwrap_or_default(),
        "author_username": node.get("authorUsername").and_then(Value::as_str).unwrap_or_default(),
        "reporter_uid": node.get("reporterUid").and_then(Value::as_str),
        "reporter_name": node.get("reporterName").and_then(Value::as_str).unwrap_or_default(),
        "reporter_username": node.get("reporterUsername").and_then(Value::as_str).unwrap_or_default(),
        "reason": node.get("reason").and_then(Value::as_str).unwrap_or_default(),
        "detail": node.get("detail").and_then(Value::as_str).unwrap_or_default(),
        "status": node.get("status").and_then(Value::as_str).unwrap_or_default(),
        "previous_status": node.get("previousStatus").and_then(Value::as_str),
        "created_at": node.get("createdAt").and_then(Value::as_u64),
        "updated_at": node.get("updatedAt").and_then(Value::as_u64),
        "resolved_at": node.get("resolvedAt").and_then(Value::as_u64),
        "resolution": node.get("resolution").filter(|value| value.is_object()).cloned(),
        "link": node.get("link").and_then(Value::as_str).unwrap_or_default()
    })
}

async fn prune_reports() -> ApiResult<()> {
    let total = count_keys("internal/reports").await?;
    if total <= REPORT_CAP as u64 {
        return Ok(());
    }
    let excess = (total - REPORT_CAP as u64).min(50);
    let oldest = rtdb::get_with(
        "internal/reports",
        &[
            ("orderBy", "\"createdAt\""),
            ("limitToFirst", &excess.to_string()),
            ("shallow", "true"),
        ],
    )
    .await?;
    for (key, _) in keyed_items(&oldest) {
        rtdb::put(&format!("internal/reports/{key}"), &Value::Null).await?;
    }
    Ok(())
}

pub async fn moderation_counts() -> ApiResult<Value> {
    let open_start = quoted("open|");
    let open_end = quoted(&range_end("open|"));
    let open = rtdb::get_with(
        "internal/reports",
        &[
            ("orderBy", "\"statusOrder\""),
            ("startAt", &open_start),
            ("endAt", &open_end),
        ],
    )
    .await
    .unwrap_or(Value::Null);
    let open_count = open.as_object().map(|map| map.len() as u64).unwrap_or(0);
    let total = count_keys("internal/reports").await.unwrap_or(0);
    let discussions = count_keys("discussions").await.unwrap_or(0);
    Ok(json!({
        "reports": { "open": open_count, "total": total },
        "discussions": discussions
    }))
}

pub async fn list_reports(
    headers: HeaderMap,
    Query(query): Query<ReportsQuery>,
) -> ApiResult<Json<Value>> {
    require_admin(&headers).await?;
    let status = match query.status.as_deref().unwrap_or("open") {
        "all" => "all",
        value => {
            if REPORT_STATUSES.contains(&value) {
                value
            } else {
                return Err(ApiError::bad_request("invalid_status", "status is not supported"));
            }
        }
    };
    let target = match query
        .target_type
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        Some(value) if value == "discussion" || value == "reply" => Some(value.to_string()),
        Some(_) => {
            return Err(ApiError::bad_request(
                "invalid_field",
                "report target is not supported",
            ))
        }
        None => None,
    };
    let limit = clamp_limit(query.limit);
    let prefix = if status == "all" {
        String::new()
    } else {
        format!("{status}|")
    };
    let mut scan = if status == "all" {
        match query
            .cursor
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
        {
            Some(value) => match value.parse::<u64>() {
                Ok(parsed) => Some(parsed.to_string()),
                Err(_) => {
                    return Err(ApiError::bad_request("invalid_request", "cursor is not valid"))
                }
            },
            None => None,
        }
    } else {
        cursor_matches(query.cursor.as_deref(), &prefix)?
    };
    let batch = limit.saturating_mul(3).clamp(12, 90);
    let mut collected: Vec<(String, Value)> = Vec::new();
    let mut range_done = false;
    for _ in 0..SCAN_ROUNDS {
        let incoming = scan.clone();
        let items = report_batch(status, scan.as_deref(), batch).await?;
        if (items.len() as u32) < batch.saturating_add(1) {
            range_done = true;
        }
        for (id, node) in items {
            let key = report_key(status, &node);
            if incoming.as_deref() == Some(key.as_str()) {
                continue;
            }
            scan = Some(key);
            if let Some(wanted) = target.as_deref() {
                if text(&node, "targetType") != wanted {
                    continue;
                }
            }
            collected.push((id, node));
            if collected.len() > limit as usize {
                break;
            }
        }
        if collected.len() > limit as usize || range_done {
            break;
        }
    }
    let has_more = collected.len() > limit as usize && !range_done;
    let page: Vec<Value> = collected
        .iter()
        .take(limit as usize)
        .map(|(id, node)| report_payload(node, id))
        .collect();
    let next_cursor = if has_more {
        collected
            .get(limit as usize - 1)
            .map(|(_, node)| report_key(status, node))
    } else {
        None
    };
    let _ = prune_reports().await;
    Ok(Json(json!({
        "data": page,
        "count": page.len(),
        "status": status,
        "type": target,
        "next_cursor": next_cursor
    })))
}

fn report_key(status: &str, node: &Value) -> String {
    if status == "all" {
        node.get("createdAt")
            .and_then(Value::as_u64)
            .unwrap_or_default()
            .to_string()
    } else {
        text(node, "statusOrder")
    }
}

async fn report_batch(
    status: &str,
    scan: Option<&str>,
    batch: u32,
) -> ApiResult<Vec<(String, Value)>> {
    let wanted_text = batch.saturating_add(1).to_string();
    let value = if status == "all" {
        let end = scan.map(quoted).unwrap_or_default();
        let mut params: Vec<(&str, &str)> = vec![
            ("orderBy", "\"createdAt\""),
            ("limitToLast", wanted_text.as_str()),
        ];
        if !end.is_empty() {
            params.push(("endAt", end.as_str()));
        }
        rtdb::get_with("internal/reports", &params).await?
    } else {
        let prefix = format!("{status}|");
        let start = scan.map(str::to_string).unwrap_or_else(|| prefix.clone());
        let start_text = quoted(&start);
        let end_text = quoted(&range_end(&prefix));
        rtdb::get_with(
            "internal/reports",
            &[
                ("orderBy", "\"statusOrder\""),
                ("startAt", &start_text),
                ("endAt", &end_text),
                ("limitToFirst", &wanted_text),
            ],
        )
        .await?
    };
    let mut items = keyed_items(&value);
    items.sort_by(|left, right| {
        if status == "all" {
            let left_at = left.1.get("createdAt").and_then(Value::as_u64).unwrap_or(0);
            let right_at = right.1.get("createdAt").and_then(Value::as_u64).unwrap_or(0);
            right_at.cmp(&left_at).then_with(|| right.0.cmp(&left.0))
        } else {
            text(&left.1, "statusOrder").cmp(&text(&right.1, "statusOrder"))
        }
    });
    Ok(items)
}

pub async fn update_report(
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(body): Json<ReportStatusBody>,
) -> ApiResult<Json<Value>> {
    let admin = require_admin(&headers).await?;
    let id = validate_report_id(&id)?;
    let status = body.status.as_deref().unwrap_or_default();
    if !REPORT_STATUSES.contains(&status) {
        return Err(ApiError::bad_request("invalid_status", "status is not supported"));
    }
    let note = clean_text(body.note.as_deref().unwrap_or_default(), NOTE_MAX);
    let path = format!("internal/reports/{id}");
    let existing = rtdb::get(&path).await?;
    if !existing.is_object() {
        return Err(ApiError::not_found("report not found"));
    }
    let now = now_millis();
    let created = existing.get("createdAt").and_then(Value::as_u64).unwrap_or(now);
    let mut updated = existing.clone();
    if let Some(object) = updated.as_object_mut() {
        object.insert("status".to_string(), json!(status));
        object.insert("statusOrder".to_string(), json!(status_order(status, created)));
        object.insert("updatedAt".to_string(), json!(now));
        if status == "open" {
            object.remove("resolvedAt");
            object.remove("resolution");
        } else {
            object.insert("resolvedAt".to_string(), json!(now));
            object.insert(
                "resolution".to_string(),
                json!({ "action": status, "admin": admin, "note": note, "at": now }),
            );
        }
        if note.is_empty() {
            object.remove("note");
        } else {
            object.insert("note".to_string(), json!(note));
        }
    }
    rtdb::put(&path, &updated).await?;
    write_audit(
        &admin,
        "moderation.report",
        Some(&id),
        json!({
            "status": status,
            "reason": text(&updated, "reason"),
            "target_type": text(&updated, "targetType"),
            "target_id": text(&updated, "targetId")
        }),
    )
    .await?;
    Ok(Json(json!({ "data": report_payload(&updated, &id) })))
}

pub async fn admin_discussion(
    headers: HeaderMap,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    require_admin(&headers).await?;
    let (id, node) = load_discussion(&id).await?;
    let mut payload = discussion_payload(&node, &id, None);
    if let Some(object) = payload.as_object_mut() {
        object.insert(
            "author_uid".to_string(),
            json!(node.get("authorUid").and_then(Value::as_str)),
        );
        object.insert("context_key".to_string(), json!(text(&node, "contextKey")));
    }
    let replies = rtdb::get_with(
        &format!("replies/{id}"),
        &[
            ("orderBy", "\"createdAt\""),
            ("limitToFirst", &CONTEXTUAL_REPLIES.to_string()),
        ],
    )
    .await
    .unwrap_or(Value::Null);
    let mut items = keyed_items(&replies);
    items.sort_by(|left, right| {
        let left_at = left.1.get("createdAt").and_then(Value::as_u64).unwrap_or(0);
        let right_at = right.1.get("createdAt").and_then(Value::as_u64).unwrap_or(0);
        left_at.cmp(&right_at)
    });
    let replies: Vec<Value> = items
        .iter()
        .map(|(reply_id, reply_node)| {
            let mut payload = reply_payload(reply_node, reply_id, None);
            if let Some(object) = payload.as_object_mut() {
                object.insert(
                    "author_uid".to_string(),
                    json!(reply_node.get("authorUid").and_then(Value::as_str)),
                );
            }
            payload
        })
        .collect();
    Ok(Json(json!({
        "data": payload,
        "replies": replies,
        "reply_count": replies.len()
    })))
}

pub async fn set_discussion_status(
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(body): Json<ModerationStatusBody>,
) -> ApiResult<Json<Value>> {
    let admin = require_admin(&headers).await?;
    let status = body.status.as_deref().unwrap_or_default();
    if !MODERATION_STATUSES.contains(&status) {
        return Err(ApiError::bad_request("invalid_status", "status is not supported"));
    }
    let (id, node) = load_discussion(&id).await?;
    let previous = text(&node, "status");
    if previous == status {
        return Ok(Json(json!({
            "data": discussion_payload(&node, &id, None),
            "applied": false
        })));
    }
    let now = now_millis();
    let created = node.get("createdAt").and_then(Value::as_u64).unwrap_or(now);
    let context = text(&node, "context");
    let comic_id = node.get("comicId").and_then(Value::as_str);
    let chapter_id = node.get("chapterId").and_then(Value::as_str);
    let link = thread_link(&context, comic_id, chapter_id, &id);
    let mut updated = node.clone();
    if let Some(object) = updated.as_object_mut() {
        object.insert("status".to_string(), json!(status));
        object.insert("updatedAt".to_string(), json!(now));
        object.insert("moderatedAt".to_string(), json!(now));
        object.insert("moderatedBy".to_string(), json!(admin));
        let kind = text(&node, "type");
        let owner = text(&node, "authorUid");
        if status == "published" {
            let keys = feed_keys(&context, comic_id, chapter_id, &kind, &owner, created)?;
            object.insert("orderKey".to_string(), json!(keys.0));
            object.insert("typeKey".to_string(), json!(keys.1));
            object.insert("authorKey".to_string(), json!(keys.2));
        } else {
            object.remove("orderKey");
            object.remove("typeKey");
            object.remove("authorKey");
        }
    }
    rtdb::put(&format!("discussions/{id}"), &updated).await?;
    let author = updated.get("authorUid").and_then(Value::as_str).unwrap_or_default();
    if !author.is_empty() {
        let label = match text(&updated, "type").as_str() {
            "review" => "review",
            "recommendation" => "recommendation",
            _ => "post",
        };
        let message = if status == "published" {
            format!("Your {label} is visible again")
        } else {
            format!("A moderator hid your {label}")
        };
        let _ = notify_user(author, &format!("mod-{id}-{now}"), "moderation", &message, Some(&link)).await;
    }
    write_audit(
        &admin,
        "moderation.content",
        Some(&id),
        json!({ "status": status, "previous": previous, "type": text(&updated, "type") }),
    )
    .await?;
    Ok(Json(json!({
        "data": discussion_payload(&updated, &id, None),
        "applied": true
    })))
}

pub async fn set_reply_status(
    headers: HeaderMap,
    Path((id, reply_id)): Path<(String, String)>,
    Json(body): Json<ModerationStatusBody>,
) -> ApiResult<Json<Value>> {
    let admin = require_admin(&headers).await?;
    let status = body.status.as_deref().unwrap_or_default();
    if !MODERATION_STATUSES.contains(&status) {
        return Err(ApiError::bad_request("invalid_status", "status is not supported"));
    }
    let (id, parent) = load_discussion(&id).await?;
    let (reply_id, node) = load_reply(&id, &reply_id).await?;
    let previous = text(&node, "status");
    if previous == status {
        return Ok(Json(json!({
            "data": reply_payload(&node, &reply_id, None),
            "applied": false
        })));
    }
    let now = now_millis();
    let mut updated = node.clone();
    if let Some(object) = updated.as_object_mut() {
        object.insert("status".to_string(), json!(status));
        object.insert("updatedAt".to_string(), json!(now));
        object.insert("moderatedAt".to_string(), json!(now));
        object.insert("moderatedBy".to_string(), json!(admin));
    }
    rtdb::put(&format!("replies/{id}/{reply_id}"), &updated).await?;
    let reply_count = recount_visible_replies(&id).await.unwrap_or_else(|_| {
        parent
            .get("replyCount")
            .and_then(Value::as_u64)
            .unwrap_or_default()
    });
    let author = updated.get("authorUid").and_then(Value::as_str).unwrap_or_default();
    if !author.is_empty() {
        let context = text(&parent, "context");
        let comic_id = parent.get("comicId").and_then(Value::as_str);
        let chapter_id = parent.get("chapterId").and_then(Value::as_str);
        let link = thread_link(&context, comic_id, chapter_id, &id);
        let message = if status == "published" {
            "Your reply is visible again"
        } else {
            "A moderator hid your reply"
        };
        let _ = notify_user(author, &format!("mod-{reply_id}-{now}"), "moderation", message, Some(&link)).await;
    }
    write_audit(
        &admin,
        "moderation.reply",
        Some(&format!("{id}/{reply_id}")),
        json!({ "status": status, "previous": previous }),
    )
    .await?;
    Ok(Json(json!({
        "data": reply_payload(&updated, &reply_id, None),
        "reply_count": reply_count,
        "applied": true
    })))
}

async fn recount_visible_replies(discussion_id: &str) -> ApiResult<u64> {
    let value = rtdb::get(&format!("replies/{discussion_id}"))
        .await
        .unwrap_or(Value::Null);
    let visible = keyed_items(&value)
        .iter()
        .filter(|(_, item)| text(item, "status") == "published")
        .count() as u64;
    rtdb::put(
        &format!("discussions/{discussion_id}/replyCount"),
        &json!(visible),
    )
    .await?;
    Ok(visible)
}

pub async fn admin_feed(
    headers: HeaderMap,
    Query(query): Query<ModerationFeedQuery>,
) -> ApiResult<Json<Value>> {
    require_admin(&headers).await?;
    let context = query.context.as_deref().unwrap_or("community");
    if !crate::routes::community::DISCUSSION_CONTEXTS.contains(&context) {
        return Err(ApiError::bad_request("invalid_field", "context is not supported"));
    }
    let context_key = match context {
        "community" => "community".to_string(),
        "comic" => format!(
            "comic:{}",
            crate::routes::catalog::identifier_of(query.comic_id.as_deref().unwrap_or_default())?
        ),
        _ => format!(
            "chapter:{}:{}",
            crate::routes::catalog::identifier_of(query.comic_id.as_deref().unwrap_or_default())?,
            crate::routes::catalog::identifier_of(query.chapter_id.as_deref().unwrap_or_default())?
        ),
    };
    let limit = clamp_limit(query.limit);
    let prefix = format!("{context_key}|");
    let cursor = cursor_matches(query.cursor.as_deref(), &prefix)?;
    let wanted = limit.saturating_add(if cursor.is_some() { 2 } else { 1 });
    let start = cursor.unwrap_or_else(|| prefix.clone());
    let wanted_text = wanted.to_string();
    let start_text = quoted(&start);
    let end_text = quoted(&range_end(&format!("{context_key}|")));
    let value = rtdb::get_with(
        "discussions",
        &[
            ("orderBy", "\"orderKey\""),
            ("startAt", &start_text),
            ("endAt", &end_text),
            ("limitToFirst", &wanted_text),
        ],
    )
    .await?;
    let mut items = keyed_items(&value);
    items.sort_by(|left, right| text(&left.1, "orderKey").cmp(&text(&right.1, "orderKey")));
    let eligible: Vec<(String, Value)> = items
        .into_iter()
        .filter(|(_, node)| {
            let key = text(&node, "orderKey");
            !key.is_empty() && key != start && text(&node, "contextKey") == context_key
        })
        .collect();
    let has_more = eligible.len() > limit as usize;
    let page: Vec<Value> = eligible
        .iter()
        .take(limit as usize)
        .map(|(id, node)| {
            let mut payload = discussion_payload(node, id, None);
            if let Some(object) = payload.as_object_mut() {
                object.insert(
                    "author_uid".to_string(),
                    json!(node.get("authorUid").and_then(Value::as_str)),
                );
                object.insert("context_key".to_string(), json!(text(node, "contextKey")));
            }
            payload
        })
        .collect();
    let next_cursor = if has_more {
        eligible
            .get(limit as usize - 1)
            .map(|(_, node)| text(node, "orderKey"))
    } else {
        None
    };
    Ok(Json(json!({
        "data": page,
        "count": page.len(),
        "context": context,
        "next_cursor": next_cursor
    })))
}
