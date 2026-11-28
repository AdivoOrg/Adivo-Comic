use crate::cache::{self, CachedPayload};
use crate::config::config;
use crate::errors::{ApiError, ApiResult};
use crate::http::client;
use crate::limiter;
use super::types::UpstreamEnvelope;
use serde_json::Value;
use std::time::Duration;

const MAX_ATTEMPTS: u32 = 3;

fn allowed_base(base: &str) -> bool {
    base.starts_with("https://premium.omnifylabs.sbs")
        || base.starts_with("https://anime.omnifylabs.sbs")
}

async fn single(path: &str, query: &[(String, String)]) -> ApiResult<(UpstreamEnvelope, Option<u64>)> {
    let cfg = config().map_err(|e| ApiError::internal(e))?;
    let base = cfg.omnify_base_url.trim_end_matches('/');
    let url = format!("{base}{path}");
    if !allowed_base(base) {
        return Err(ApiError::internal("upstream host is not allowed"));
    }
    limiter::acquire().await?;
    let response = client()
        .get(&url)
        .header("X-API-Key", &cfg.omnify_api_key)
        .query(query)
        .send()
        .await
        .map_err(|_| ApiError::upstream("catalog unreachable"))?;
    let retry_after = response
        .headers()
        .get("retry-after")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.parse::<u64>().ok());
    let status = response.status();
    if !status.is_success() {
        return Err(match status.as_u16() {
            429 => ApiError::rate_limited(retry_after.unwrap_or(5)),
            404 => ApiError::not_found("catalog entry not found"),
            401 | 403 => ApiError::upstream("catalog authentication rejected"),
            _ => ApiError::upstream_status(
                status.as_u16(),
                if status.is_server_error() {
                    "Catalog service is temporarily unavailable.".to_string()
                } else {
                    "Catalog request could not be completed.".to_string()
                },
            ),
        });
    }
    let envelope: UpstreamEnvelope = response
        .json()
        .await
        .map_err(|_| ApiError::upstream("catalog payload malformed"))?;
    if envelope.success == Some(false) {
        return Err(ApiError::upstream(
            envelope
                .message
                .unwrap_or_else(|| "catalog reported failure".to_string()),
        ));
    }
    Ok((envelope, retry_after))
}

pub async fn fetch(path: &str, query: &[(String, String)]) -> ApiResult<UpstreamEnvelope> {
    let mut last_error = ApiError::upstream("catalog unavailable");
    for attempt_index in 0..MAX_ATTEMPTS {
        match single(path, query).await {
            Ok((envelope, _)) => return Ok(envelope),
            Err(error) => {
                let retryable = error.status.as_u16() == 429 || error.status.is_server_error();
                let retry_after = error.retry_after;
                last_error = error;
                if !retryable || attempt_index + 1 >= MAX_ATTEMPTS {
                    break;
                }
                let delay = retry_after.unwrap_or_else(|| 1 << attempt_index);
                tokio::time::sleep(Duration::from_secs(delay.min(8))).await;
            }
        }
    }
    Err(last_error)
}

pub async fn cached(
    key: &str,
    ttl: Duration,
    path: &str,
    query: &[(String, String)],
) -> ApiResult<CachedPayload> {
    let owned_path = path.to_string();
    let owned_query = query.to_vec();
    cache::get_or_load(key, ttl, move || async move {
        let envelope = fetch(&owned_path, &owned_query).await?;
        Ok(CachedPayload {
            body: envelope.data.unwrap_or(Value::Null),
            pagination: envelope.pagination,
        })
    })
    .await
}

pub fn param(key: &str, value: impl Into<String>) -> (String, String) {
    (key.to_string(), value.into())
}
