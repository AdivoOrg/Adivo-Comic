use axum::{extract::Query, http::HeaderMap, Json};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::clock::now_millis;
use crate::errors::{ApiError, ApiResult};
use crate::firebase::rtdb::{self, CasResult};
use crate::limiter;
use crate::routes::session::require_session;

pub const REACTION_KINDS: [&str; 5] = ["happy", "sad", "neutral", "surprised", "angry"];
const REACTION_CONTEXTS: [&str; 1] = ["chapter"];
const REACTION_LIMIT: u64 = 30;
const COUNT_CAP: i64 = 10_000_000;
const CAS_ATTEMPTS: u32 = 6;

#[derive(Deserialize)]
pub struct CountsQuery {
    pub context: Option<String>,
    pub target_id: Option<String>,
}

#[derive(Deserialize)]
pub struct ReactionBody {
    pub context: Option<String>,
    pub target_id: Option<String>,
    pub kind: Option<String>,
}

fn validate_context(value: &str) -> ApiResult<&'static str> {
    REACTION_CONTEXTS
        .iter()
        .find(|entry| **entry == value)
        .copied()
        .ok_or_else(|| ApiError::bad_request("invalid_field", "reaction context is not supported"))
}

fn validate_target(value: &str) -> ApiResult<String> {
    let id = value.trim();
    let valid = id.len() >= 8
        && id.len() <= 160
        && id
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || character == '-' || character == '_');
    if valid {
        Ok(id.to_string())
    } else {
        Err(ApiError::bad_request("invalid_id", "reaction target is not valid"))
    }
}

fn validate_kind(value: &str) -> ApiResult<&'static str> {
    REACTION_KINDS
        .iter()
        .find(|entry| **entry == value)
        .copied()
        .ok_or_else(|| ApiError::bad_request("invalid_field", "reaction kind is not supported"))
}

fn counts_path(context: &str, target: &str) -> String {
    format!("reactions/{context}/{target}")
}

fn user_path(uid: &str, context: &str, target: &str) -> String {
    format!("users/{uid}/reactions/{context}/{target}")
}

pub async fn counts_for(context: &str, target: &str) -> ApiResult<Value> {
    let stored = rtdb::get(&counts_path(context, target)).await?;
    let mut counts = serde_json::Map::new();
    for kind in REACTION_KINDS {
        let count = stored.get(kind).and_then(Value::as_u64).unwrap_or(0);
        counts.insert((*kind).to_string(), json!(count));
    }
    Ok(Value::Object(counts))
}

pub async fn user_kind(uid: &str, context: &str, target: &str) -> ApiResult<Option<String>> {
    let stored = rtdb::get(&user_path(uid, context, target)).await?;
    Ok(stored
        .get("kind")
        .and_then(Value::as_str)
        .filter(|kind| REACTION_KINDS.contains(kind))
        .map(str::to_string))
}

async fn shift(path: &str, delta: i64) -> ApiResult<()> {
    for _ in 0..CAS_ATTEMPTS {
        let read = rtdb::get_with_etag(path).await?;
        let current = read.value.as_u64().unwrap_or(0) as i64;
        let next = (current + delta).clamp(0, COUNT_CAP);
        match rtdb::put_if_match(path, &json!(next), &read.etag).await? {
            CasResult::Applied => return Ok(()),
            CasResult::Conflict => continue,
        }
    }
    Err(ApiError::conflict(
        "reaction_busy",
        "The reaction could not be recorded. Try again.",
    ))
}

pub async fn list_counts(
    headers: HeaderMap,
    Query(query): Query<CountsQuery>,
) -> ApiResult<Json<Value>> {
    let context = validate_context(query.context.as_deref().unwrap_or_default().trim())?;
    let target = validate_target(query.target_id.as_deref().unwrap_or_default().trim())?;
    let counts = counts_for(context, &target).await?;
    let mine = match require_session(&headers).await {
        Ok(session) => user_kind(&session.uid, context, &target).await?,
        Err(_) => None,
    };
    Ok(Json(json!({ "data": { "counts": counts, "mine": mine } })))
}

pub async fn toggle(headers: HeaderMap, Json(body): Json<ReactionBody>) -> ApiResult<Json<Value>> {
    let session = require_session(&headers).await?;
    let context = validate_context(body.context.as_deref().unwrap_or_default().trim())?;
    let target = validate_target(body.target_id.as_deref().unwrap_or_default().trim())?;
    let kind = validate_kind(body.kind.as_deref().unwrap_or_default().trim())?;
    limiter::acquire_at(
        &format!("internal/limiter/reaction/{}", session.uid),
        REACTION_LIMIT,
        "Too many reactions.",
    )
    .await?;
    let record = user_path(&session.uid, context, &target);
    let counts_base = counts_path(context, &target);
    let stored_kind = rtdb::get(&record)
        .await?
        .get("kind")
        .and_then(Value::as_str)
        .filter(|value| REACTION_KINDS.contains(value))
        .map(str::to_string);
    let active: Option<&'static str> = match stored_kind.as_deref() {
        Some(existing) if existing == kind => {
            shift(&format!("{counts_base}/{kind}"), -1).await?;
            rtdb::put(&record, &Value::Null).await?;
            None
        }
        Some(existing) => {
            shift(&format!("{counts_base}/{existing}"), -1).await?;
            shift(&format!("{counts_base}/{kind}"), 1).await?;
            rtdb::put(&record, &json!({ "kind": kind, "at": now_millis() })).await?;
            Some(kind)
        }
        None => {
            shift(&format!("{counts_base}/{kind}"), 1).await?;
            rtdb::put(&record, &json!({ "kind": kind, "at": now_millis() })).await?;
            Some(kind)
        }
    };
    let counts = counts_for(context, &target).await?;
    Ok(Json(json!({ "data": { "kind": active, "counts": counts } })))
}
