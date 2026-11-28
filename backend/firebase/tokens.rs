use crate::config::config;
use crate::errors::{ApiError, ApiResult};
use crate::http::client;
use jsonwebtoken::{Algorithm, EncodingKey, Header, encode};
use serde::Deserialize;
use std::collections::HashMap;
use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};
use tokio::sync::Mutex;

const DATABASE_SCOPES: &str =
    "https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/userinfo.email";
const IDENTITY_SCOPES: &str =
    "https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/firebase https://www.googleapis.com/auth/cloud-platform";

#[derive(Deserialize)]
struct TokenResponse {
    access_token: String,
    expires_in: u64,
}

struct CachedToken {
    value: String,
    expires_at: u64,
}

static CACHE: OnceLock<Mutex<HashMap<&'static str, CachedToken>>> = OnceLock::new();

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

fn mint_assertion(scope: &str) -> ApiResult<String> {
    let cfg = config().map_err(|e| ApiError::internal(e))?;
    let sa = &cfg.service_account;
    let issued = now();
    let claims = serde_json::json!({
        "iss": sa.client_email,
        "scope": scope,
        "aud": sa.token_uri,
        "iat": issued,
        "exp": issued + 3600
    });
    let mut header = Header::new(Algorithm::RS256);
    header.kid = Some(sa.private_key_id.clone());
    let key = EncodingKey::from_rsa_pem(sa.private_key.as_bytes())
        .map_err(|_| ApiError::internal("service account key is unusable"))?;
    encode(&header, &claims, &key).map_err(|_| ApiError::internal("token signing failed"))
}

async fn fetch_fresh(scope: &'static str) -> ApiResult<CachedToken> {
    let cfg = config().map_err(|e| ApiError::internal(e))?;
    let assertion = mint_assertion(scope)?;
    let response = client()
        .post(&cfg.service_account.token_uri)
        .form(&[
            ("grant_type", "urn:ietf:params:oauth:grant-type:jwt-bearer"),
            ("assertion", assertion.as_str()),
        ])
        .send()
        .await
        .map_err(|_| ApiError::internal("token endpoint unreachable"))?;
    if !response.status().is_success() {
        return Err(ApiError::internal("token exchange rejected"));
    }
    let parsed: TokenResponse = response
        .json()
        .await
        .map_err(|_| ApiError::internal("token response malformed"))?;
    Ok(CachedToken {
        value: parsed.access_token,
        expires_at: now() + parsed.expires_in.saturating_sub(60),
    })
}

async fn scoped(scope: &'static str) -> ApiResult<String> {
    let slot = CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    {
        let guard = slot.lock().await;
        if let Some(cached) = guard.get(scope) {
            if cached.expires_at > now() {
                return Ok(cached.value.clone());
            }
        }
    }
    let mut guard = slot.lock().await;
    if let Some(cached) = guard.get(scope) {
        if cached.expires_at > now() {
            return Ok(cached.value.clone());
        }
    }
    let fresh = fetch_fresh(scope).await?;
    let value = fresh.value.clone();
    guard.insert(scope, fresh);
    Ok(value)
}

pub async fn access_token() -> ApiResult<String> {
    scoped(DATABASE_SCOPES).await
}

pub async fn identity_token() -> ApiResult<String> {
    scoped(IDENTITY_SCOPES).await
}
