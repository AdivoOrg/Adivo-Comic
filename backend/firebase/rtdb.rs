use crate::config::config;
use crate::errors::{ApiError, ApiResult};
use crate::http::client;
use serde_json::Value;

use super::tokens::access_token;

pub struct EtagRead {
    pub value: Value,
    pub etag: String,
}

pub enum CasResult {
    Applied,
    Conflict,
}

fn base(path: &str) -> ApiResult<String> {
    let cfg = config().map_err(|e| ApiError::internal(e))?;
    let configured = cfg.firebase_database_url.trim();
    let target = path.trim_start_matches('/');
    match configured.split_once('?') {
        Some((origin, query)) => Ok(format!(
            "{}/{target}.json?{query}",
            origin.trim_end_matches('/')
        )),
        None => Ok(format!(
            "{configured}/{target}.json",
            configured = configured.trim_end_matches('/')
        )),
    }
}

pub async fn get(path: &str) -> ApiResult<Value> {
    let token = access_token().await?;
    let response = client()
        .get(base(path)?)
        .bearer_auth(token)
        .send()
        .await
        .map_err(|_| ApiError::internal("database unreachable"))?;
    if !response.status().is_success() {
        return Err(ApiError::internal("database read rejected"));
    }
    response
        .json()
        .await
        .map_err(|_| ApiError::internal("database payload malformed"))
}

pub async fn get_with(path: &str, query: &[(&str, &str)]) -> ApiResult<Value> {
    let token = access_token().await?;
    let response = client()
        .get(base(path)?)
        .bearer_auth(token)
        .query(query)
        .send()
        .await
        .map_err(|_| ApiError::internal("database unreachable"))?;
    if !response.status().is_success() {
        return Err(ApiError::internal("database read rejected"));
    }
    response
        .json()
        .await
        .map_err(|_| ApiError::internal("database payload malformed"))
}

pub async fn get_recent(path: &str, order_by: &str, limit_to_last: u32) -> ApiResult<Value> {
    let query = [
        ("orderBy", order_by),
        ("limitToLast", &limit_to_last.to_string()),
    ];
    match get_with(path, &query).await {
        Ok(value) => Ok(value),
        Err(_) => get(path).await,
    }
}

pub async fn get_with_etag(path: &str) -> ApiResult<EtagRead> {
    let token = access_token().await?;
    let response = client()
        .get(base(path)?)
        .bearer_auth(token)
        .header("X-Firebase-ETag", "true")
        .send()
        .await
        .map_err(|_| ApiError::internal("database unreachable"))?;
    if !response.status().is_success() {
        return Err(ApiError::internal("database read rejected"));
    }
    let etag = response
        .headers()
        .get("etag")
        .and_then(|v| v.to_str().ok())
        .map(|v| v.to_string())
        .ok_or_else(|| ApiError::internal("database etag missing"))?;
    let value: Value = response
        .json()
        .await
        .map_err(|_| ApiError::internal("database payload malformed"))?;
    Ok(EtagRead { value, etag })
}

pub async fn put_if_match(path: &str, value: &Value, etag: &str) -> ApiResult<CasResult> {
    let token = access_token().await?;
    let response = client()
        .put(base(path)?)
        .bearer_auth(token)
        .header("If-Match", etag)
        .json(value)
        .send()
        .await
        .map_err(|_| ApiError::internal("database unreachable"))?;
    match response.status().as_u16() {
        200 => Ok(CasResult::Applied),
        412 => Ok(CasResult::Conflict),
        _ => Err(ApiError::internal("database write rejected")),
    }
}

pub async fn put(path: &str, value: &Value) -> ApiResult<()> {
    let token = access_token().await?;
    let response = client()
        .put(base(path)?)
        .bearer_auth(token)
        .json(value)
        .send()
        .await
        .map_err(|_| ApiError::internal("database unreachable"))?;
    if !response.status().is_success() {
        return Err(ApiError::internal("database write rejected"));
    }
    Ok(())
}
