use serde_json::Value;
use std::time::{SystemTime, UNIX_EPOCH};

pub fn now_millis() -> u64 {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default();
    now.as_secs().saturating_mul(1000) + u64::from(now.subsec_millis())
}

pub fn millis_to_seconds(value: &Value) -> Option<u64> {
    value.as_u64().map(|millis| millis / 1000)
}

pub fn audit_key() -> String {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default();
    let millis = now.as_secs() * 1000 + u64::from(now.subsec_millis());
    format!("{:013}-{:03}", millis, now.subsec_micros() % 1000)
}
