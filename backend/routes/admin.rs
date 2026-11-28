use crate::config::config;
use crate::errors::{ApiError, ApiResult};
use crate::firebase::identity::{self, AccountRecord};
use crate::firebase::rtdb;
use crate::firebase::verify::{admin_uid_matches, verify_request};
use crate::limiter;
use crate::omnify::client::{cached, param};
use crate::routes::announcements::announcements_list;
use crate::clock::{audit_key, now_millis};
use crate::routes::catalog::{TTL_DETAIL, identifier_of};
use axum::Json;
use axum::extract::{Path, Query};
use axum::http::HeaderMap;
use serde::Deserialize;
use serde_json::{Value, json};
const ADMIN_RATE_LIMIT: u64 = 120;
const AUDIT_MAX_ENTRIES: usize = 400;

#[derive(Deserialize)]
pub struct UsersQuery {
    pub q: Option<String>,
    #[serde(rename = "page_token", alias = "pageToken")]
    pub page_token: Option<String>,
    #[serde(rename = "page_size", alias = "pageSize")]
    pub page_size: Option<u32>,
}

#[derive(Deserialize)]
pub struct StatusBody {
    pub disabled: bool,
}

#[derive(Deserialize)]
pub struct CurationItem {
    pub comic_id: String,
}

#[derive(Deserialize)]
pub struct CurationBody {
    pub items: Vec<CurationItem>,
}

#[derive(Deserialize)]
pub struct AuditQuery {
    pub limit: Option<u32>,
}

fn validate_uid(uid: &str) -> ApiResult<()> {
    let valid = !uid.is_empty()
        && uid.len() <= 128
        && uid.chars().all(|character| {
            character.is_ascii_alphanumeric() || character == '-' || character == '_'
        });
    if valid {
        Ok(())
    } else {
        Err(ApiError::bad_request("invalid_uid", "uid is not valid"))
    }
}

fn validate_email(email: &str) -> ApiResult<()> {
    let valid = email.len() >= 3
        && email.len() <= 254
        && email.contains('@')
        && !email
            .chars()
            .any(|character| character.is_whitespace() || character.is_control());
    if valid {
        Ok(())
    } else {
        Err(ApiError::bad_request("invalid_email", "email is not valid"))
    }
}

pub async fn require_admin(headers: &HeaderMap) -> ApiResult<String> {
    let authorization = headers
        .get("authorization")
        .and_then(|value| value.to_str().ok());
    let claims = verify_request(authorization)
        .await?
        .ok_or_else(|| ApiError::unauthorized("sign in required"))?;
    if !admin_uid_matches(&claims.sub) {
        return Err(ApiError::forbidden("admin access required"));
    }
    limiter::acquire_at(
        &format!("internal/limiter/admin/{}", claims.sub),
        ADMIN_RATE_LIMIT,
        "Too many admin actions. Try again shortly.",
    )
    .await?;
    Ok(claims.sub)
}

async fn prune_audit() -> ApiResult<()> {
    let shallow = rtdb::get_with("internal/audit", &[("shallow", "true")]).await?;
    let mut keys: Vec<String> = shallow
        .as_object()
        .map(|map| map.keys().cloned().collect())
        .unwrap_or_default();
    if keys.len() <= AUDIT_MAX_ENTRIES {
        return Ok(());
    }
    keys.sort();
    let excess = keys.len() - AUDIT_MAX_ENTRIES;
    for key in keys.iter().take(excess) {
        rtdb::put(&format!("internal/audit/{}", key), &Value::Null).await?;
    }
    Ok(())
}

pub async fn write_audit(
    admin: &str,
    action: &str,
    target: Option<&str>,
    detail: Value,
) -> ApiResult<()> {
    let entry = json!({
        "at": now_millis(),
        "admin": admin,
        "action": action,
        "target": target,
        "detail": detail
    });
    rtdb::put(&format!("internal/audit/{}", audit_key()), &entry).await?;
    let _ = prune_audit().await;
    Ok(())
}

fn millis_to_seconds(value: &Option<String>) -> Option<u64> {
    value
        .as_deref()
        .and_then(|text| text.parse::<u64>().ok())
        .map(|millis| millis / 1000)
}


fn public_account(record: &AccountRecord, profile: &Value) -> Value {
    let mut providers: Vec<String> = record
        .providers
        .iter()
        .map(|provider| provider.provider_id.clone())
        .filter(|provider| !provider.is_empty())
        .collect();
    providers.sort();
    providers.dedup();
    json!({
        "uid": record.local_id,
        "email": record.email,
        "email_verified": record.email_verified,
        "disabled": record.disabled,
        "created_at": millis_to_seconds(&record.created_at),
        "last_login_at": millis_to_seconds(&record.last_login_at),
        "providers": providers,
        "sessions_valid_since": record
            .valid_since
            .as_deref()
            .and_then(|text| text.parse::<u64>().ok()),
        "username": profile.get("username").and_then(Value::as_str),
        "display_name": profile.get("displayName").and_then(Value::as_str)
    })
}

async fn with_profile(record: &AccountRecord) -> Value {
    let profile = rtdb::get(&format!("profiles/{}", record.local_id))
        .await
        .unwrap_or(Value::Null);
    public_account(record, &profile)
}

pub async fn count_keys(path: &str) -> ApiResult<u64> {
    let shallow = rtdb::get_with(path, &[("shallow", "true")]).await?;
    Ok(shallow
        .as_object()
        .map(|map| map.len() as u64)
        .unwrap_or(0))
}

pub async fn users(headers: HeaderMap, Query(query): Query<UsersQuery>) -> ApiResult<Json<Value>> {
    require_admin(&headers).await?;
    let term = query
        .q
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let mut next_token: Option<String> = None;
    let records: Vec<AccountRecord> = match term {
        Some(value) if value.contains('@') => {
            validate_email(value)?;
            identity::lookup_email(value).await?
        }
        Some(value) => {
            validate_uid(value)?;
            identity::lookup_uid(value).await?
        }
        None => {
            let page_size = query.page_size.unwrap_or(10).clamp(1, 20);
            let page_token = query
                .page_token
                .as_deref()
                .map(str::trim)
                .filter(|value| !value.is_empty() && value.len() <= 1024);
            let (listed, next, _) = identity::list(page_size, page_token).await?;
            next_token = next;
            listed
        }
    };
    let mut data: Vec<Value> = Vec::with_capacity(records.len());
    for record in &records {
        data.push(with_profile(record).await);
    }
    Ok(Json(json!({ "data": data, "next_page_token": next_token })))
}

pub async fn set_status(
    headers: HeaderMap,
    Path(uid): Path<String>,
    Json(body): Json<StatusBody>,
) -> ApiResult<Json<Value>> {
    let admin = require_admin(&headers).await?;
    validate_uid(&uid)?;
    if admin == uid {
        return Err(ApiError::bad_request(
            "invalid_target",
            "the admin account cannot change its own status",
        ));
    }
    let record = identity::set_disabled(&uid, body.disabled).await?;
    write_audit(
        &admin,
        "user.status",
        Some(&uid),
        json!({ "disabled": body.disabled }),
    )
    .await?;
    Ok(Json(json!({ "data": with_profile(&record).await })))
}

pub async fn revoke_sessions(headers: HeaderMap, Path(uid): Path<String>) -> ApiResult<Json<Value>> {
    let admin = require_admin(&headers).await?;
    validate_uid(&uid)?;
    if admin == uid {
        return Err(ApiError::bad_request(
            "invalid_target",
            "the admin account cannot revoke its own sessions",
        ));
    }
    let record = identity::revoke_sessions(&uid).await?;
    write_audit(&admin, "user.revoke_sessions", Some(&uid), json!({})).await?;
    Ok(Json(json!({ "data": with_profile(&record).await })))
}

fn curation_items(value: &Value) -> Vec<Value> {
    let mut items: Vec<Value> = value
        .as_object()
        .map(|map| {
            map.values()
                .map(|entry| {
                    json!({
                        "comic_id": entry.get("comicId").and_then(Value::as_str),
                        "position": entry.get("position").and_then(Value::as_i64),
                        "added_at": entry.get("addedAt").and_then(Value::as_u64)
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    items.sort_by(|left, right| {
        let left_at = left.get("position").and_then(Value::as_i64).unwrap_or(0);
        let right_at = right.get("position").and_then(Value::as_i64).unwrap_or(0);
        left_at.cmp(&right_at)
    });
    items
}

pub async fn get_curation(headers: HeaderMap) -> ApiResult<Json<Value>> {
    require_admin(&headers).await?;
    let value = rtdb::get("curated/home").await.unwrap_or(Value::Null);
    Ok(Json(json!({ "data": curation_items(&value) })))
}

pub async fn put_curation(
    headers: HeaderMap,
    Json(body): Json<CurationBody>,
) -> ApiResult<Json<Value>> {
    let admin = require_admin(&headers).await?;
    if body.items.len() > 12 {
        return Err(ApiError::bad_request(
            "invalid_curation",
            "at most 12 items can be curated",
        ));
    }
    let mut seen = std::collections::HashSet::new();
    let mut ids: Vec<String> = Vec::with_capacity(body.items.len());
    for item in &body.items {
        let comic_id = identifier_of(item.comic_id.trim())?;
        if !seen.insert(comic_id.clone()) {
            return Err(ApiError::bad_request("invalid_curation", "duplicate comic id"));
        }
        ids.push(comic_id);
    }
    for comic_id in &ids {
        let key = format!("detail:{}", comic_id);
        let params = vec![param("id", comic_id.as_str())];
        if cached(&key, TTL_DETAIL, "/comic/detail", &params).await.is_err() {
            return Err(ApiError::bad_request(
                "invalid_curation",
                format!("comic {} is not available", comic_id),
            ));
        }
    }
    let mut map = serde_json::Map::new();
    for (position, comic_id) in ids.iter().enumerate() {
        map.insert(
            comic_id.clone(),
            json!({
                "comicId": comic_id,
                "position": position,
                "addedAt": now_millis()
            }),
        );
    }
    let value = if map.is_empty() {
        Value::Null
    } else {
        Value::Object(map)
    };
    rtdb::put("curated/home", &value).await?;
    crate::cache::invalidate("featured").await;
    write_audit(&admin, "curation.home", None, json!({ "count": ids.len() })).await?;
    Ok(Json(json!({ "data": curation_items(&value) })))
}

pub async fn audit_log(
    headers: HeaderMap,
    Query(query): Query<AuditQuery>,
) -> ApiResult<Json<Value>> {
    require_admin(&headers).await?;
    let limit = query.limit.unwrap_or(50).clamp(1, 100);
    let value = rtdb::get("internal/audit").await.unwrap_or(Value::Null);
    let mut entries: Vec<Value> = value
        .as_object()
        .map(|map| {
            map.iter()
                .map(|(key, entry)| {
                    let mut item = entry.clone();
                    if let Some(object) = item.as_object_mut() {
                        object.insert("key".to_string(), json!(key));
                    }
                    item
                })
                .collect()
        })
        .unwrap_or_default();
    entries.sort_by(|left, right| {
        let left_key = left.get("key").and_then(Value::as_str).unwrap_or("");
        let right_key = right.get("key").and_then(Value::as_str).unwrap_or("");
        right_key.cmp(left_key)
    });
    let capped: Vec<Value> = entries.into_iter().take(limit as usize).collect();
    Ok(Json(json!({ "data": capped })))
}

pub async fn overview(headers: HeaderMap) -> ApiResult<Json<Value>> {
    require_admin(&headers).await?;
    let rate_limit = config()
        .map_err(|e| ApiError::internal(e))?
        .rate_limit_per_minute;
    let upstream = match limiter::window_count("internal/limiter/upstream").await {
        Ok(count) => json!({ "count": count, "limit": rate_limit, "database": "ok" }),
        Err(_) => json!({ "count": Value::Null, "limit": rate_limit, "database": "unreachable" }),
    };
    let announcements = rtdb::get("announcements").await.unwrap_or(Value::Null);
    let items = announcements_list(&announcements);
    let active = items
        .iter()
        .filter(|item| item.get("status").and_then(Value::as_str) == Some("active"))
        .count();
    let curated = rtdb::get("curated/home").await.unwrap_or(Value::Null);
    let accounts_total = count_keys("profiles").await?;
    let community = super::moderation::moderation_counts()
        .await
        .unwrap_or_else(|_| json!({ "reports": { "open": 0, "total": 0 }, "discussions": 0 }));
    let recent = rtdb::get("internal/audit").await.unwrap_or(Value::Null);
    let mut recent_entries: Vec<Value> = recent
        .as_object()
        .map(|map| map.iter().map(|(_, value)| value.clone()).collect())
        .unwrap_or_default();
    recent_entries.sort_by(|left, right| {
        let left_at = left.get("at").and_then(Value::as_u64).unwrap_or(0);
        let right_at = right.get("at").and_then(Value::as_u64).unwrap_or(0);
        right_at.cmp(&left_at)
    });
    recent_entries.truncate(5);
    Ok(Json(json!({
        "data": {
            "upstream": upstream,
            "accounts_total": accounts_total,
            "announcements": { "active": active, "total": items.len() },
            "curated_items": curation_items(&curated).len(),
            "reports": community.get("reports").cloned().unwrap_or_else(|| json!({ "open": 0, "total": 0 })),
            "discussions": community.get("discussions").cloned().unwrap_or(Value::Number(0.into())),
            "recent_actions": recent_entries
        }
    })))
}
