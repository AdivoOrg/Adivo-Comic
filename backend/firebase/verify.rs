use crate::config::config;
use crate::errors::{ApiError, ApiResult};
use crate::http::client;
use jsonwebtoken::jwk::JwkSet;
use jsonwebtoken::{DecodingKey, Validation, decode, decode_header};
use serde::Deserialize;
use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};
use tokio::sync::Mutex;

const CERT_URL: &str =
    "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
const CERT_TTL_SECONDS: u64 = 5 * 3600;

#[derive(Deserialize)]
pub struct IdTokenClaims {
    pub sub: String,
    pub iss: String,
    pub aud: String,
    pub exp: u64,
    pub iat: u64,
    #[serde(default)]
    pub firebase: serde_json::Value,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub email: Option<String>,
    #[serde(default)]
    pub picture: Option<String>,
}

struct KeyCache {
    set: JwkSet,
    fetched_at: u64,
}

static KEYS: OnceLock<Mutex<Option<KeyCache>>> = OnceLock::new();

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

async fn key_for(kid: &str, force: bool) -> ApiResult<DecodingKey> {
    let slot = KEYS.get_or_init(|| Mutex::new(None));
    let mut guard = slot.lock().await;
    let stale = guard
        .as_ref()
        .map(|cached| now().saturating_sub(cached.fetched_at) >= CERT_TTL_SECONDS)
        .unwrap_or(true);
    if force || stale || guard.is_none() {
        let response = client()
            .get(CERT_URL)
            .send()
            .await
            .map_err(|_| ApiError::internal("identity keys unreachable"))?;
        if !response.status().is_success() {
            return Err(ApiError::internal("identity keys rejected"));
        }
        let set: JwkSet = response
            .json()
            .await
            .map_err(|_| ApiError::internal("identity keys malformed"))?;
        if set.keys.is_empty() {
            return Err(ApiError::internal("identity keys unusable"));
        }
        *guard = Some(KeyCache {
            set,
            fetched_at: now(),
        });
    }
    let cache = guard.as_ref().expect("key cache populated");
    let jwk = cache
        .set
        .find(kid)
        .ok_or_else(|| ApiError::unauthorized("unknown signing key"))?;
    DecodingKey::from_jwk(jwk).map_err(|_| ApiError::internal("signing key unusable"))
}

pub async fn verify_id_token(token: &str) -> ApiResult<IdTokenClaims> {
    let cfg = config().map_err(|e| ApiError::internal(e))?;
    let header = decode_header(token).map_err(|_| ApiError::unauthorized("malformed token"))?;
    let kid = header
        .kid
        .clone()
        .ok_or_else(|| ApiError::unauthorized("token key id missing"))?;
    let key = match key_for(&kid, false).await {
        Ok(found) => found,
        Err(first) => match key_for(&kid, true).await {
            Ok(refreshed) => refreshed,
            Err(_) => return Err(first),
        },
    };
    let mut validation = Validation::new(jsonwebtoken::Algorithm::RS256);
    validation.set_issuer(&[format!(
        "https://securetoken.google.com/{}",
        cfg.service_account.project_id
    )]);
    validation.set_audience(&[cfg.service_account.project_id.clone()]);
    validation.validate_exp = true;
    validation.validate_nbf = false;
    let decoded = decode::<IdTokenClaims>(token, &key, &validation)
        .map_err(|_| ApiError::unauthorized("token verification failed"))?;
    if decoded.claims.sub.is_empty() {
        return Err(ApiError::unauthorized("token subject missing"));
    }
    Ok(decoded.claims)
}

pub fn bearer_token(header: Option<&str>) -> Option<&str> {
    let value = header?;
    let token = value.strip_prefix("Bearer ")?;
    if token.is_empty() {
        None
    } else {
        Some(token)
    }
}

pub async fn verify_request(authorization: Option<&str>) -> ApiResult<Option<IdTokenClaims>> {
    match bearer_token(authorization) {
        Some(token) => verify_id_token(token).await.map(Some),
        None => Ok(None),
    }
}

pub fn admin_uid_matches(uid: &str) -> bool {
    config()
        .map(|cfg| cfg.firebase_admin_uid == uid)
        .unwrap_or(false)
}
