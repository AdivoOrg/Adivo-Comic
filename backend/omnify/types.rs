use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
pub struct UpstreamEnvelope {
    #[serde(default)]
    pub success: Option<bool>,
    #[serde(default)]
    pub data: Option<serde_json::Value>,
    #[serde(default)]
    pub pagination: Option<serde_json::Value>,
    #[serde(default)]
    pub message: Option<String>,
}

#[derive(Serialize, Clone)]
pub struct ComicCard {
    pub id: String,
    pub title: String,
    pub kind: String,
    pub status: Option<String>,
    pub content_rating: Option<String>,
    pub rating: f64,
    pub poster: Option<String>,
    pub synopsis: Option<String>,
    pub languages: Vec<String>,
    pub latest_chapter: Option<f64>,
    pub updated_at: Option<String>,
}

#[derive(Serialize, Clone)]
pub struct NameSlug {
    pub name: String,
    pub slug: String,
}

#[derive(Serialize, Clone)]
pub struct ComicDetail {
    pub id: String,
    pub title: String,
    pub alt_titles: Vec<String>,
    pub kind: String,
    pub status: Option<String>,
    pub content_rating: Option<String>,
    pub year: Option<i64>,
    pub rating: f64,
    pub rating_count: Option<i64>,
    pub follows_total: Option<i64>,
    pub poster: Option<String>,
    pub synopsis: Option<String>,
    pub authors: Vec<String>,
    pub artists: Vec<String>,
    pub genres: Vec<NameSlug>,
    pub tags: Vec<NameSlug>,
    pub languages: Vec<String>,
    pub latest_chapter: Option<f64>,
}

#[derive(Serialize, Clone)]
pub struct Chapter {
    pub id: String,
    pub number: Option<f64>,
    pub volume: Option<i64>,
    pub title: String,
    pub lang: String,
    pub group: Option<String>,
    pub date: Option<String>,
    pub votes: Option<i64>,
}

#[derive(Serialize, Clone)]
pub struct ChapterGroup {
    pub lang: String,
    pub chapters: Vec<Chapter>,
}

#[derive(Serialize, Clone)]
pub struct ReadPage {
    pub page: i64,
    pub url: String,
    pub width: Option<i64>,
    pub height: Option<i64>,
}

#[derive(Serialize, Clone)]
pub struct ReadChapter {
    pub chapter_id: String,
    pub number: Option<f64>,
    pub title: String,
    pub lang: String,
    pub total_pages: i64,
    pub pages: Vec<ReadPage>,
    #[serde(skip)]
    pub upstream_previous: Option<UpstreamNeighbor>,
    #[serde(skip)]
    pub upstream_next: Option<UpstreamNeighbor>,
}

#[derive(Clone)]
pub struct UpstreamNeighbor {
    pub id: String,
    pub number: Option<f64>,
}
