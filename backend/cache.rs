use crate::errors::ApiError;
use moka::future::Cache;
use moka::Expiry;
use serde_json::Value;
use std::sync::Arc;
use std::sync::OnceLock;
use std::time::Duration;
use tokio::sync::OnceCell;

#[derive(Clone)]
pub struct CachedPayload {
    pub body: Value,
    pub pagination: Option<Value>,
}

struct Entry {
    payload: CachedPayload,
    ttl: Duration,
}

struct EntryExpiry;

impl Expiry<String, Arc<Entry>> for EntryExpiry {
    fn expire_after_create(
        &self,
        _key: &String,
        value: &Arc<Entry>,
        _current_time: std::time::Instant,
    ) -> Option<Duration> {
        Some(value.ttl)
    }
}

static CACHE: OnceLock<Cache<String, Arc<Entry>>> = OnceLock::new();

fn store() -> &'static Cache<String, Arc<Entry>> {
    CACHE.get_or_init(|| {
        Cache::builder()
            .max_capacity(4096)
            .expire_after(EntryExpiry)
            .build()
    })
}

pub async fn invalidate(key: &str) {
    store().invalidate(key).await;
}

pub async fn get_or_load<F, Fut>(key: &str, ttl: Duration, loader: F) -> Result<CachedPayload, ApiError>
where
    F: FnOnce() -> Fut,
    Fut: std::future::Future<Output = Result<CachedPayload, ApiError>>,
{
    let failure: Arc<OnceCell<ApiError>> = Arc::new(OnceCell::new());
    let captured = failure.clone();
    let entry = store()
        .optionally_get_with(key.to_string(), async move {
            match loader().await {
                Ok(payload) => Some(Arc::new(Entry { payload, ttl })),
                Err(error) => {
                    let _ = captured.set(error);
                    None
                }
            }
        })
        .await;
    match entry {
        Some(found) => Ok(found.payload.clone()),
        None => Err(failure
            .get()
            .cloned()
            .unwrap_or_else(|| ApiError::upstream("catalog unavailable"))),
    }
}
