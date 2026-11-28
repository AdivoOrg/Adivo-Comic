use crate::cache::{self, CachedPayload};
use crate::errors::{ApiError, ApiResult};
use crate::firebase::rtdb;
use crate::clock::now_millis;
use crate::routes::admin::{require_admin, write_audit};
use crate::routes::notifications::fanout_announcement;
use axum::Json;
use axum::extract::Path;
use axum::http::HeaderMap;
use serde::Deserialize;
use serde_json::{Value, json};
use std::time::Duration;

const TTL_ANNOUNCEMENTS: Duration = Duration::from_secs(60);
const CACHE_KEY: &str = "announcements:public";

#[derive(Deserialize)]
pub struct AnnouncementBody {
    pub title: Option<String>,
    pub body: Option<String>,
    pub link: Option<String>,
    pub status: Option<String>,
}

fn clean_text(value: Option<String>, min: usize, max: usize, field: &str) -> ApiResult<String> {
    let text = value.unwrap_or_default().trim().to_string();
    let length = text.chars().count();
    let valid = length >= min
        && length <= max
        && !text.chars().any(|character| character.is_control());
    if valid {
        Ok(text)
    } else {
        Err(ApiError::bad_request(
            "invalid_field",
            format!("{field} must be between {min} and {max} characters"),
        ))
    }
}

fn clean_link(value: Option<String>) -> ApiResult<Option<String>> {
    let text = value.unwrap_or_default().trim().to_string();
    if text.is_empty() {
        return Ok(None);
    }
    let valid = text.len() <= 300
        && text.starts_with('/')
        && !text.starts_with("//")
        && !text.contains('\\')
        && !text
            .chars()
            .any(|character| character.is_whitespace() || character.is_control());
    if valid {
        Ok(Some(text))
    } else {
        Err(ApiError::bad_request(
            "invalid_link",
            "link must be a relative path such as /explore",
        ))
    }
}

fn validate_announcement_id(id: &str) -> ApiResult<()> {
    let valid = !id.is_empty()
        && id.len() <= 20
        && id.chars().all(|character| character.is_ascii_digit());
    if valid {
        Ok(())
    } else {
        Err(ApiError::bad_request("invalid_id", "announcement id is not valid"))
    }
}

pub fn announcements_list(value: &Value) -> Vec<Value> {
    let mut items: Vec<Value> = value
        .as_object()
        .map(|map| {
            map.iter()
                .map(|(id, entry)| {
                    let mut item = entry.clone();
                    if let Some(object) = item.as_object_mut() {
                        object.insert("id".to_string(), json!(id));
                    }
                    item
                })
                .collect()
        })
        .unwrap_or_default();
    items.sort_by(|left, right| {
        let left_at = left.get("createdAt").and_then(Value::as_u64).unwrap_or(0);
        let right_at = right.get("createdAt").and_then(Value::as_u64).unwrap_or(0);
        right_at.cmp(&left_at)
    });
    items
}

pub fn public_announcement(value: &Value) -> Value {
    json!({
        "id": value.get("id"),
        "title": value.get("title"),
        "body": value.get("body"),
        "link": value.get("link"),
        "status": value.get("status"),
        "created_at": value.get("createdAt"),
        "updated_at": value.get("updatedAt")
    })
}

pub fn active_announcements(value: &Value) -> Vec<Value> {
    announcements_list(value)
        .into_iter()
        .filter(|item| item.get("status").and_then(Value::as_str) == Some("active"))
        .map(|item| {
            json!({
                "id": item.get("id"),
                "title": item.get("title"),
                "body": item.get("body"),
                "link": item.get("link"),
                "created_at": item.get("createdAt")
            })
        })
        .collect()
}

pub async fn public_list() -> ApiResult<Json<Value>> {
    let payload = cache::get_or_load(CACHE_KEY, TTL_ANNOUNCEMENTS, || async {
        let value = rtdb::get("announcements").await.unwrap_or(Value::Null);
        Ok(CachedPayload {
            body: json!(active_announcements(&value)),
            pagination: None,
        })
    })
    .await?;
    Ok(Json(json!({ "data": payload.body, "pagination": Value::Null })))
}

pub async fn list(headers: HeaderMap) -> ApiResult<Json<Value>> {
    require_admin(&headers).await?;
    let value = rtdb::get("announcements").await.unwrap_or(Value::Null);
    let data: Vec<Value> = announcements_list(&value).iter().map(public_announcement).collect();
    Ok(Json(json!({ "data": data })))
}

pub async fn create(headers: HeaderMap, Json(body): Json<AnnouncementBody>) -> ApiResult<Json<Value>> {
    let admin = require_admin(&headers).await?;
    let title = clean_text(body.title, 3, 120, "title")?;
    let text = clean_text(body.body, 3, 500, "body")?;
    let fanout_link = body.link.clone();
    let link = clean_link(body.link)?;
    let id = now_millis().to_string();
    let entry = json!({
        "title": title,
        "body": text,
        "link": link,
        "status": "active",
        "createdAt": now_millis(),
        "updatedAt": now_millis()
    });
    rtdb::put(&format!("announcements/{}", id), &entry).await?;
    cache::invalidate(CACHE_KEY).await;
    let notified = fanout_announcement(&id, &title, fanout_link.as_deref()).await;
    write_audit(
        &admin,
        "announcement.create",
        Some(&id),
        json!({ "title": title, "notified": notified }),
    )
    .await?;
    let mut data = entry;
    data["id"] = json!(id);
    let mut payload = public_announcement(&data);
    payload["notified"] = json!(notified);
    Ok(Json(json!({ "data": payload })))
}

pub async fn update(
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(body): Json<AnnouncementBody>,
) -> ApiResult<Json<Value>> {
    let admin = require_admin(&headers).await?;
    validate_announcement_id(&id)?;
    let path = format!("announcements/{}", id);
    let existing = rtdb::get(&path).await?;
    if existing.is_null() {
        return Err(ApiError::not_found("announcement not found"));
    }
    let mut next = existing;
    let mut changed: Vec<&str> = Vec::new();
    if body.title.is_some() {
        let title = clean_text(body.title, 3, 120, "title")?;
        next["title"] = json!(title);
        changed.push("title");
    }
    if body.body.is_some() {
        let text = clean_text(body.body, 3, 500, "body")?;
        next["body"] = json!(text);
        changed.push("body");
    }
    if body.link.is_some() {
        let link = clean_link(body.link)?;
        next["link"] = json!(link);
        changed.push("link");
    }
    if let Some(status) = body.status.as_deref() {
        if status != "active" && status != "archived" {
            return Err(ApiError::bad_request(
                "invalid_status",
                "status must be active or archived",
            ));
        }
        next["status"] = json!(status);
        changed.push("status");
    }
    if changed.is_empty() {
        return Err(ApiError::bad_request("invalid_request", "no fields to update"));
    }
    next["updatedAt"] = json!(now_millis());
    rtdb::put(&path, &next).await?;
    cache::invalidate(CACHE_KEY).await;
    write_audit(&admin, "announcement.update", Some(&id), json!({ "fields": changed })).await?;
    next["id"] = json!(id);
    Ok(Json(json!({ "data": public_announcement(&next) })))
}

pub async fn delete(headers: HeaderMap, Path(id): Path<String>) -> ApiResult<Json<Value>> {
    let admin = require_admin(&headers).await?;
    validate_announcement_id(&id)?;
    let path = format!("announcements/{}", id);
    let existing = rtdb::get(&path).await?;
    if existing.is_null() {
        return Err(ApiError::not_found("announcement not found"));
    }
    rtdb::put(&path, &Value::Null).await?;
    cache::invalidate(CACHE_KEY).await;
    write_audit(&admin, "announcement.delete", Some(&id), json!({})).await?;
    Ok(Json(json!({ "data": { "deleted": id } })))
}
