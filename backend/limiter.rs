use crate::config::config;
use crate::errors::{ApiError, ApiResult};
use crate::firebase::rtdb::{CasResult, get, get_with_etag, put_if_match};
use serde_json::{Value, json};
use std::time::{SystemTime, UNIX_EPOCH};

const WINDOW_SECONDS: u64 = 60;
const UPSTREAM_PATH: &str = "internal/limiter/upstream";
const MAX_CAS_ATTEMPTS: usize = 6;

fn now_second() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

fn prune_and_count(bucket: &Value, now: u64) -> (serde_json::Map<String, Value>, u64) {
    let mut cleaned = serde_json::Map::new();
    let mut total: u64 = 0;
    if let Some(entries) = bucket.as_object() {
        for (key, value) in entries {
            let second = key.parse::<u64>().unwrap_or(0);
            if now.saturating_sub(second) < WINDOW_SECONDS {
                let count = value.as_u64().unwrap_or(0);
                total += count;
                cleaned.insert(key.clone(), value.clone());
            }
        }
    }
    (cleaned, total)
}

pub async fn acquire_at(path: &str, limit: u64, message: &str) -> ApiResult<()> {
    for _ in 0..MAX_CAS_ATTEMPTS {
        let now = now_second();
        let read = get_with_etag(path).await?;
        let (cleaned, total) = prune_and_count(&read.value, now);
        if total >= limit {
            let oldest = cleaned
                .keys()
                .filter_map(|key| key.parse::<u64>().ok())
                .min()
                .unwrap_or(now);
            let retry_after = WINDOW_SECONDS.saturating_sub(now.saturating_sub(oldest)).max(1);
            return Err(ApiError::rate_limited_with(retry_after, message));
        }
        let key = now.to_string();
        let mut next = cleaned;
        let current = next
            .get(&key)
            .and_then(|value| value.as_u64())
            .unwrap_or(0);
        next.insert(key, json!(current + 1));
        let next_value = Value::Object(next);
        match put_if_match(path, &next_value, &read.etag).await? {
            CasResult::Applied => return Ok(()),
            CasResult::Conflict => continue,
        }
    }
    Err(ApiError::rate_limited_with(1, message))
}

pub async fn acquire() -> ApiResult<()> {
    let limit = config()
        .map_err(|e| ApiError::internal(e))?
        .rate_limit_per_minute as u64;
    acquire_at(
        UPSTREAM_PATH,
        limit,
        "Catalog service is busy. Try again shortly.",
    )
    .await
}

pub async fn window_count(path: &str) -> ApiResult<u64> {
    let bucket = get(path).await?;
    Ok(prune_and_count(&bucket, now_second()).1)
}
