use crate::config::config;
use crate::errors::{ApiError, ApiResult};
use crate::firebase::tokens::identity_token;
use crate::http::client;
use serde::Deserialize;
use serde_json::{Value, json};

#[derive(Deserialize)]
pub struct ProviderInfo {
    #[serde(rename = "providerId", default)]
    pub provider_id: String,
}

#[derive(Deserialize)]
pub struct AccountRecord {
    #[serde(rename = "localId", default)]
    pub local_id: String,
    #[serde(default)]
    pub email: Option<String>,
    #[serde(rename = "emailVerified", default)]
    pub email_verified: bool,
    #[serde(default)]
    pub disabled: bool,
    #[serde(rename = "createdAt", default)]
    pub created_at: Option<String>,
    #[serde(rename = "lastLoginAt", default)]
    pub last_login_at: Option<String>,
    #[serde(rename = "providerUserInfo", default)]
    pub providers: Vec<ProviderInfo>,
    #[serde(rename = "validSince", default)]
    pub valid_since: Option<String>,
}

fn endpoint(suffix: &str) -> ApiResult<String> {
    let cfg = config().map_err(|e| ApiError::internal(e))?;
    Ok(format!(
        "https://identitytoolkit.googleapis.com/v1/projects/{}/accounts:{}",
        cfg.service_account.project_id, suffix
    ))
}

async fn call(suffix: &str, body: &Value) -> ApiResult<Value> {
    let token = identity_token().await?;
    let response = client()
        .post(endpoint(suffix)?)
        .bearer_auth(token)
        .json(body)
        .send()
        .await
        .map_err(|_| ApiError::internal("identity service unreachable"))?;
    let status = response.status();
    let payload: Value = response
        .json()
        .await
        .map_err(|_| ApiError::internal("identity payload malformed"))?;
    if !status.is_success() {
        return Err(identity_error(&payload));
    }
    Ok(payload)
}

fn identity_error(payload: &Value) -> ApiError {
    let reason = payload
        .pointer("/error/status")
        .and_then(Value::as_str)
        .unwrap_or("");
    let message = payload
        .pointer("/error/message")
        .and_then(Value::as_str)
        .unwrap_or("");
    let code = if reason.is_empty() {
        message.split_whitespace().next().unwrap_or("")
    } else {
        reason
    };
    match code {
        "NOT_FOUND" | "USER_NOT_FOUND" | "EMAIL_NOT_FOUND" => {
            ApiError::not_found("account not found")
        }
        "INVALID_ARGUMENT" | "EMAIL_EXISTS" | "INVALID_EMAIL" => {
            ApiError::bad_request("invalid_request", "identity request rejected")
        }
        _ => ApiError::internal("identity service error"),
    }
}

fn parse_accounts(value: &Value, key: &str) -> Vec<AccountRecord> {
    value
        .get(key)
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| serde_json::from_value::<AccountRecord>(item.clone()).ok())
                .collect()
        })
        .unwrap_or_default()
}

async fn lookup(body: Value) -> ApiResult<Vec<AccountRecord>> {
    let payload = call("lookup", &body).await?;
    Ok(parse_accounts(&payload, "users"))
}

pub async fn lookup_email(email: &str) -> ApiResult<Vec<AccountRecord>> {
    lookup(json!({ "email": [email] })).await
}

pub async fn lookup_uid(uid: &str) -> ApiResult<Vec<AccountRecord>> {
    lookup(json!({ "localId": [uid] })).await
}

pub async fn list(
    page_size: u32,
    page_token: Option<&str>,
) -> ApiResult<(Vec<AccountRecord>, Option<String>, u64)> {
    let mut body = json!({ "pageSize": page_size });
    if let Some(token) = page_token {
        body["pageToken"] = json!(token);
    }
    let payload = call("query", &body).await?;
    let records = parse_accounts(&payload, "userInfo");
    let next = payload
        .get("nextPageToken")
        .and_then(Value::as_str)
        .map(str::to_string);
    let total = payload
        .get("recordsCount")
        .and_then(|value| value.as_u64().or_else(|| value.as_str().and_then(|text| text.parse().ok())))
        .unwrap_or(records.len() as u64);
    Ok((records, next, total))
}

async fn update(body: Value, uid: &str) -> ApiResult<AccountRecord> {
    call("update", &body).await?;
    let records = lookup_uid(uid).await?;
    records
        .into_iter()
        .next()
        .ok_or_else(|| ApiError::not_found("account not found"))
}

pub async fn set_disabled(uid: &str, disabled: bool) -> ApiResult<AccountRecord> {
    update(json!({ "localId": uid, "disableUser": disabled }), uid).await
}

pub async fn revoke_sessions(uid: &str) -> ApiResult<AccountRecord> {
    let now_seconds = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    update(
        json!({ "localId": uid, "validSince": now_seconds.to_string() }),
        uid,
    )
    .await
}

