use reqwest::Client;
use std::sync::OnceLock;
use std::time::Duration;

static CLIENT: OnceLock<Client> = OnceLock::new();

pub fn client() -> &'static Client {
    CLIENT.get_or_init(|| {
        Client::builder()
            .timeout(Duration::from_secs(20))
            .connect_timeout(Duration::from_secs(5))
            .gzip(true)
            .pool_max_idle_per_host(8)
            .user_agent("AdivoComic/1.0")
            .build()
            .expect("http client builds")
    })
}
