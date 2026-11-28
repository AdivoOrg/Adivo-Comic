use crate::clock::now_millis;
use crate::errors::{ApiError, ApiResult};
use crate::firebase::rtdb;
use crate::limiter;
use crate::routes::session::require_session;
use axum::Json;
use axum::http::HeaderMap;
use serde::Deserialize;
use serde_json::{Value, json};

const MAX_STORED: usize = 60;
const MAX_FANOUT: usize = 500;
const MAX_MARK: usize = 100;
const LINK_MAX: usize = 300;

#[derive(Deserialize)]
pub struct MarkReadBody {
    pub ids: Option<Vec<String>>,
    pub all: Option<bool>,
}

fn notification_id(value: &str) -> ApiResult<String> {
    let id = value.trim().to_string();
    let valid = !id.is_empty()
        && id.len() <= 40
        && id.chars().all(|character| {
            character.is_ascii_alphanumeric() || character == '-' || character == '_'
        });
    if valid {
        Ok(id)
    } else {
        Err(ApiError::bad_request(
            "invalid_id",
            "notification id is not valid",
        ))
    }
}

fn clean_body(value: &str) -> String {
    value
        .chars()
        .filter(|character| !character.is_control())
        .collect::<String>()
        .trim()
        .chars()
        .take(300)
        .collect()
}

fn clean_link(value: Option<&str>) -> Option<String> {
    let text = value.unwrap_or_default().trim().to_string();
    if text.is_empty() {
        return None;
    }
    let valid = text.len() <= LINK_MAX
        && text.starts_with('/')
        && !text.starts_with("//")
        && !text.contains('\\')
        && !text
            .chars()
            .any(|character| character.is_whitespace() || character.is_control());
    if valid {
        Some(text)
    } else {
        None
    }
}

fn sorted_items(value: &Value) -> Vec<Value> {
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

pub async fn write_notification(uid: &str, id: &str, entry: &Value) -> ApiResult<()> {
    rtdb::put(&format!("users/{}/notifications/{}", uid, id), entry).await
}

pub async fn prune_notifications(uid: &str) -> ApiResult<()> {
    let value = rtdb::get(&format!("users/{}/notifications", uid)).await?;
    let items = sorted_items(&value);
    if items.len() <= MAX_STORED {
        return Ok(());
    }
    for item in items.iter().skip(MAX_STORED) {
        if let Some(id) = item.get("id").and_then(Value::as_str) {
            rtdb::put(&format!("users/{}/notifications/{}", uid, id), &Value::Null).await?;
        }
    }
    Ok(())
}

pub async fn fanout_announcement(id: &str, title: &str, link: Option<&str>) -> u64 {
    let owners = match rtdb::get_with("profiles", &[("shallow", "true")]).await {
        Ok(value) => value
            .as_object()
            .map(|map| {
                map.keys()
                    .cloned()
                    .take(MAX_FANOUT)
                    .collect::<Vec<String>>()
            })
            .unwrap_or_default(),
        Err(_) => Vec::new(),
    };
    let entry = json!({
        "kind": "announcement",
        "body": clean_body(title),
        "link": clean_link(link),
        "createdAt": now_millis(),
        "read": false
    });
    let notification_id = format!("announcement-{}", id);
    let mut notified = 0u64;
    for uid in owners {
        if write_notification(&uid, &notification_id, &entry).await.is_ok() {
            notified += 1;
        }
    }
    notified
}

pub async fn list(headers: HeaderMap) -> ApiResult<Json<Value>> {
    let session = require_session(&headers).await?;
    let value = rtdb::get(&format!("users/{}/notifications", session.uid))
        .await
        .unwrap_or(Value::Null);
    let items = sorted_items(&value);
    let stored_count = items.len();
    let unread = items
        .iter()
        .filter(|item| item.get("read").and_then(Value::as_bool) == Some(false))
        .count();
    let visible: Vec<Value> = items.into_iter().take(MAX_STORED).collect();
    if stored_count > MAX_STORED {
        prune_notifications(&session.uid).await?;
    }
    Ok(Json(json!({ "data": visible, "unread": unread })))
}

pub async fn mark_read(
    headers: HeaderMap,
    Json(body): Json<MarkReadBody>,
) -> ApiResult<Json<Value>> {
    let session = require_session(&headers).await?;
    limiter::acquire_at(
        &format!("internal/limiter/account/{}", session.uid),
        90,
        "Too many account actions. Try again shortly.",
    )
    .await?;
    let all = body.all.unwrap_or(false);
    let requested: Vec<String> = match body.ids {
        Some(values) => {
            if values.len() > MAX_MARK {
                return Err(ApiError::bad_request(
                    "invalid_request",
                    "too many notifications in one request",
                ));
            }
            let mut cleaned = Vec::with_capacity(values.len());
            for value in values {
                cleaned.push(notification_id(&value)?);
            }
            cleaned
        }
        None => Vec::new(),
    };
    if !all && requested.is_empty() {
        return Err(ApiError::bad_request(
            "invalid_request",
            "provide notification ids or all",
        ));
    }
    let path = format!("users/{}/notifications", session.uid);
    let value = rtdb::get(&path).await.unwrap_or(Value::Null);
    let items = sorted_items(&value);
    let known: std::collections::HashSet<String> = items
        .iter()
        .filter_map(|item| item.get("id").and_then(Value::as_str).map(str::to_string))
        .collect();
    let targets: Vec<String> = if all {
        items
            .iter()
            .filter(|item| item.get("read").and_then(Value::as_bool) == Some(false))
            .filter_map(|item| item.get("id").and_then(Value::as_str).map(str::to_string))
            .collect()
    } else {
        requested
            .into_iter()
            .filter(|id| known.contains(id))
            .collect()
    };
    for id in &targets {
        rtdb::put(&format!("{}/{}/read", path, id), &json!(true)).await?;
    }
    let marked: std::collections::HashSet<&String> = targets.iter().collect();
    let unread = items
        .iter()
        .filter(|item| {
            item.get("read").and_then(Value::as_bool) == Some(false)
                && !item
                    .get("id")
                    .and_then(Value::as_str)
                    .map(|id| marked.contains(&&id.to_string()))
                    .unwrap_or(false)
        })
        .count();
    Ok(Json(json!({ "data": { "marked": targets.len(), "unread": unread } })))
}
