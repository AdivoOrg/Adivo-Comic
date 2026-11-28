use serde::Deserialize;
use std::sync::OnceLock;

#[derive(Debug, Clone)]
pub struct Config {
    pub app_base_url: String,
    pub omnify_base_url: String,
    pub omnify_api_key: String,
    pub rate_limit_per_minute: u32,
    pub firebase_database_url: String,
    pub firebase_admin_uid: String,
    pub service_account: ServiceAccount,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ServiceAccount {
    pub project_id: String,
    pub private_key_id: String,
    pub private_key: String,
    pub client_email: String,
    pub token_uri: String,
}

static CONFIG: OnceLock<Config> = OnceLock::new();

fn require(key: &str) -> Result<String, String> {
    std::env::var(key).map_err(|_| format!("missing environment variable {key}"))
}

fn load() -> Result<Config, String> {
    let service_account_json = require("FIREBASE_SERVICE_ACCOUNT_JSON")?;
    let service_account: ServiceAccount = serde_json::from_str(&service_account_json)
        .map_err(|_| "FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON".to_string())?;
    let rate_limit = require("OMNIFY_RATE_LIMIT_PER_MINUTE")?
        .parse::<u32>()
        .map_err(|_| "OMNIFY_RATE_LIMIT_PER_MINUTE must be an integer".to_string())?;
    if rate_limit == 0 || rate_limit > 300 {
        return Err("OMNIFY_RATE_LIMIT_PER_MINUTE must be between 1 and 300".to_string());
    }
    Ok(Config {
        app_base_url: require("APP_BASE_URL")?,
        omnify_base_url: require("OMNIFY_API_BASE_URL")?,
        omnify_api_key: require("OMNIFY_API_KEY")?,
        rate_limit_per_minute: rate_limit,
        firebase_database_url: require("FIREBASE_DATABASE_URL")?,
        firebase_admin_uid: require("FIREBASE_ADMIN_UID")?,
        service_account,
    })
}

pub fn config() -> Result<&'static Config, String> {
    if let Some(existing) = CONFIG.get() {
        return Ok(existing);
    }
    let loaded = load()?;
    let _ = CONFIG.set(loaded);
    Ok(CONFIG.get().expect("config initialized"))
}
