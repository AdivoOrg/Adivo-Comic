use crate::cache::{self, CachedPayload};
use crate::firebase::rtdb;
use crate::errors::{ApiError, ApiResult};
use crate::omnify::client::{cached, fetch, param};
use crate::omnify::normalize;
use crate::omnify::types::{Chapter, ChapterGroup, ComicCard, ComicDetail, ReadChapter};
use axum::Json;
use axum::extract::{Path, Query};
use serde::Deserialize;
use serde_json::{Value, json};
use std::time::Duration;

const KINDS: [&str; 3] = ["manga", "manhwa", "manhua"];
const PERIODS: [&str; 5] = ["trending", "daily", "weekly", "monthly", "all_time"];
const SORTS: [&str; 5] = ["latest", "new_manga", "popularity", "rating", "title"];
const STATUSES: [&str; 3] = ["ongoing", "completed", "hiatus"];
const LANGS: [&str; 3] = ["all", "en", "id"];
const ORDERS: [&str; 2] = ["asc", "desc"];

const TTL_LIST: Duration = Duration::from_secs(300);
pub const TTL_DETAIL: Duration = Duration::from_secs(600);
const TTL_FEATURED: Duration = Duration::from_secs(120);
const TTL_CHAPTERS: Duration = Duration::from_secs(300);
const TTL_READ: Duration = Duration::from_secs(1800);
const TTL_FILTERS: Duration = Duration::from_secs(3600);
const TTL_SUGGEST: Duration = Duration::from_secs(120);

#[derive(Deserialize)]
pub struct ListQuery {
    pub period: Option<String>,
    pub sort: Option<String>,
    #[serde(rename = "type")]
    pub kind: Option<String>,
    pub page: Option<u32>,
    pub per_page: Option<u32>,
    pub lang: Option<String>,
    pub q: Option<String>,
    pub genre: Option<String>,
    pub status: Option<String>,
    pub order: Option<String>,
    pub limit: Option<u32>,
}

fn page_of(query: &ListQuery) -> u32 {
    query.page.unwrap_or(1).clamp(1, 500)
}

fn per_page_of(query: &ListQuery) -> u32 {
    query.per_page.unwrap_or(20).clamp(1, 50)
}

fn kind_of(query: &ListQuery) -> ApiResult<Option<String>> {
    match query.kind.as_deref() {
        None => Ok(None),
        Some(value) if KINDS.contains(&value) => Ok(Some(value.to_string())),
        Some(_) => Err(ApiError::bad_request("invalid_type", "type must be manga, manhwa, or manhua")),
    }
}

fn lang_of(query: &ListQuery) -> ApiResult<String> {
    match query.lang.as_deref() {
        None => Ok("all".to_string()),
        Some(value) if LANGS.contains(&value) => Ok(value.to_string()),
        Some(_) => Err(ApiError::bad_request("invalid_lang", "lang must be all, en, or id")),
    }
}

fn slug_of(value: &str, field: &str) -> ApiResult<String> {
    let valid = value.len() <= 60
        && value
            .chars()
            .all(|character| character.is_ascii_lowercase() || character.is_ascii_digit() || character == '-');
    if valid {
        Ok(value.to_string())
    } else {
        Err(ApiError::bad_request("invalid_filter", format!("{field} is not valid")))
    }
}

pub fn identifier_of(value: &str) -> ApiResult<String> {
    let valid = !value.is_empty()
        && value.len() <= 160
        && value
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || character == '-');
    if valid {
        Ok(value.to_string())
    } else {
        Err(ApiError::bad_request("invalid_id", "identifier is not valid"))
    }
}

fn cards_response(payload: CachedPayload) -> Json<Value> {
    let items = normalize::list_items(&payload.body);
    let cards: Vec<ComicCard> = items.iter().filter_map(normalize::comic_card).collect();
    Json(json!({
        "data": cards,
        "pagination": payload.pagination
    }))
}

pub async fn health() -> Json<Value> {
    Json(json!({ "status": "ok", "service": "adivo-comic-api" }))
}

pub async fn popular(Query(query): Query<ListQuery>) -> ApiResult<Json<Value>> {
    let period = match query.period.as_deref() {
        None => "trending".to_string(),
        Some(value) if PERIODS.contains(&value) => value.to_string(),
        Some(_) => {
            return Err(ApiError::bad_request(
                "invalid_period",
                "period must be trending, daily, weekly, monthly, or all_time",
            ));
        }
    };
    let kind = kind_of(&query)?;
    let lang = lang_of(&query)?;
    let page = page_of(&query);
    let per_page = per_page_of(&query);
    let mut params = vec![
        param("period", &period),
        param("lang", &lang),
        param("page", page.to_string()),
        param("per_page", per_page.to_string()),
    ];
    if let Some(kind) = &kind {
        params.push(param("type", kind));
    }
    let key = format!("popular:{period}:{kind:?}:{lang}:{page}:{per_page}");
    let payload = cached(&key, TTL_LIST, "/comic/popular", &params).await?;
    Ok(cards_response(payload))
}

pub async fn latest(Query(query): Query<ListQuery>) -> ApiResult<Json<Value>> {
    list_simple(&query, "/comic/latest", "latest").await
}

pub async fn recent(Query(query): Query<ListQuery>) -> ApiResult<Json<Value>> {
    list_simple(&query, "/comic/recent", "recent").await
}

async fn list_simple(query: &ListQuery, path: &str, name: &str) -> ApiResult<Json<Value>> {
    let kind = kind_of(query)?;
    let lang = lang_of(query)?;
    let page = page_of(query);
    let per_page = per_page_of(query);
    let mut params = vec![
        param("lang", &lang),
        param("page", page.to_string()),
        param("per_page", per_page.to_string()),
    ];
    if let Some(kind) = &kind {
        params.push(param("type", kind));
    }
    let key = format!("{name}:{kind:?}:{lang}:{page}:{per_page}");
    let payload = cached(&key, TTL_LIST, path, &params).await?;
    Ok(cards_response(payload))
}

pub async fn catalog(Query(query): Query<ListQuery>) -> ApiResult<Json<Value>> {
    let sort = match query.sort.as_deref() {
        None => "latest".to_string(),
        Some(value) if SORTS.contains(&value) => value.to_string(),
        Some(_) => {
            return Err(ApiError::bad_request(
                "invalid_sort",
                "sort must be latest, new_manga, popularity, rating, or title",
            ));
        }
    };
    let status = match query.status.as_deref() {
        None => None,
        Some(value) if STATUSES.contains(&value) => Some(value.to_string()),
        Some(_) => {
            return Err(ApiError::bad_request(
                "invalid_status",
                "status must be ongoing, completed, or hiatus",
            ));
        }
    };
    let types = split_csv(query.kind.as_deref(), &KINDS, "type")?;
    let genres = split_csv(query.genre.as_deref(), &[], "genre")?;
    if !genres.is_empty() {
        let payload = cached("filters", TTL_FILTERS, "/comic/filters", &[]).await?;
        let known = normalize::known_genre_slugs(&payload.body);
        for genre in &genres {
            if !known.contains(genre) {
                return Err(ApiError::bad_request("invalid_genre", format!("genre {genre} is not available")));
            }
        }
    }
    let page = page_of(&query);
    let per_page = per_page_of(&query);
    let order = if sort == "title" { "asc" } else { "desc" };
    let mut params = vec![
        param("sort", &sort),
        param("sort_order", order),
        param("page", page.to_string()),
        param("per_page", per_page.to_string()),
    ];
    if !types.is_empty() {
        params.push(param("types", types.join(",")));
    }
    if !genres.is_empty() {
        params.push(param("genre", genres.join(",")));
    }
    if let Some(status) = &status {
        params.push(param("status", status));
    }
    let key = format!(
        "catalog:{sort}:{types:?}:{genres:?}:{status:?}:{page}:{per_page}"
    );
    let payload = cached(&key, TTL_LIST, "/comic/filter", &params).await?;
    Ok(cards_response(payload))
}

fn split_csv(raw: Option<&str>, allowed: &[&str], field: &str) -> ApiResult<Vec<String>> {
    let Some(value) = raw else {
        return Ok(Vec::new());
    };
    let mut out = Vec::new();
    for part in value.split(',') {
        let trimmed = part.trim();
        if trimmed.is_empty() {
            continue;
        }
        if !allowed.is_empty() && !allowed.contains(&trimmed) {
            return Err(ApiError::bad_request(
                "invalid_filter",
                format!("{field} value {trimmed} is not valid"),
            ));
        }
        if trimmed.len() > 40
            || !trimmed
                .chars()
                .all(|character| character.is_ascii_lowercase() || character.is_ascii_digit() || character == '-')
        {
            return Err(ApiError::bad_request(
                "invalid_filter",
                format!("{field} value {trimmed} is not valid"),
            ));
        }
        if !out.contains(&trimmed.to_string()) {
            out.push(trimmed.to_string());
        }
    }
    if out.len() > 12 {
        return Err(ApiError::bad_request(
            "invalid_filter",
            format!("too many {field} values"),
        ));
    }
    Ok(out)
}

fn card_from_detail(detail: &ComicDetail) -> ComicCard {
    ComicCard {
        id: detail.id.clone(),
        title: detail.title.clone(),
        kind: detail.kind.clone(),
        status: detail.status.clone(),
        content_rating: detail.content_rating.clone(),
        rating: detail.rating,
        poster: detail.poster.clone(),
        synopsis: detail.synopsis.clone(),
        languages: detail.languages.clone(),
        latest_chapter: detail.latest_chapter,
        updated_at: None,
    }
}

pub async fn featured(Query(query): Query<ListQuery>) -> ApiResult<Json<Value>> {
    let per_page = per_page_of(&query).clamp(1, 12) as usize;
    let payload = cache::get_or_load("featured", TTL_FEATURED, || async {
        let curated = rtdb::get("curated/home").await.unwrap_or(Value::Null);
        let mut entries: Vec<(i64, String)> = curated
            .as_object()
            .map(|map| {
                map.values()
                    .filter_map(|value| {
                        let position = value.get("position")?.as_i64()?;
                        let comic_id = value.get("comicId")?.as_str()?.to_string();
                        Some((position, comic_id))
                    })
                    .collect()
            })
            .unwrap_or_default();
        entries.sort_by_key(|(position, _)| *position);
        entries.truncate(12);
        if !entries.is_empty() {
            let mut cards: Vec<ComicCard> = Vec::new();
            for (_, comic_id) in entries {
                if identifier_of(&comic_id).is_err() {
                    continue;
                }
                let key = format!("detail:{}", comic_id);
                let params = vec![param("id", &comic_id)];
                if let Ok(detail_payload) = cached(&key, TTL_DETAIL, "/comic/detail", &params).await {
                    if let Some(detail) = normalize::comic_detail(&detail_payload.body) {
                        cards.push(card_from_detail(&detail));
                    }
                }
            }
            if !cards.is_empty() {
                return Ok(CachedPayload {
                    body: serde_json::to_value(&cards).unwrap_or(Value::Null),
                    pagination: None,
                });
            }
        }
        let params = vec![
            param("slug", "home"),
            param("page", "1"),
            param("per_page", "12"),
        ];
        let envelope = fetch("/comic/recommendations", &params).await?;
        let items = normalize::list_items(&envelope.data.unwrap_or(Value::Null));
        let cards: Vec<ComicCard> = items.iter().filter_map(normalize::comic_card).collect();
        Ok(CachedPayload {
            body: serde_json::to_value(&cards).unwrap_or(Value::Null),
            pagination: None,
        })
    })
    .await?;
    let sliced = payload
        .body
        .as_array()
        .map(|items| Value::Array(items.iter().take(per_page).cloned().collect()))
        .unwrap_or(Value::Null);
    Ok(Json(json!({ "data": sliced, "pagination": Value::Null })))
}

pub async fn recommendations(Query(query): Query<ListQuery>) -> ApiResult<Json<Value>> {
    let page = page_of(&query);
    let per_page = per_page_of(&query);
    let params = vec![
        param("slug", "home"),
        param("page", page.to_string()),
        param("per_page", per_page.to_string()),
    ];
    let key = format!("recommendations:{page}:{per_page}");
    let payload = cached(&key, TTL_LIST, "/comic/recommendations", &params).await?;
    Ok(cards_response(payload))
}

pub async fn search(Query(query): Query<ListQuery>) -> ApiResult<Json<Value>> {
    let term = query.q.clone().unwrap_or_default();
    let trimmed = term.trim();
    if trimmed.len() < 2 || trimmed.len() > 120 {
        return Err(ApiError::bad_request(
            "invalid_query",
            "search query must be between 2 and 120 characters",
        ));
    }
    let kind = kind_of(&query)?;
    let lang = lang_of(&query)?;
    let page = page_of(&query);
    let per_page = per_page_of(&query);
    let mut params = vec![
        param("q", trimmed),
        param("lang", &lang),
        param("page", page.to_string()),
        param("per_page", per_page.to_string()),
    ];
    if let Some(kind) = &kind {
        params.push(param("types", kind));
    }
    if let Some(genre) = &query.genre {
        params.push(param("genre", slug_of(genre, "genre")?));
    }
    if let Some(status) = &query.status {
        if !STATUSES.contains(&status.as_str()) {
            return Err(ApiError::bad_request(
                "invalid_status",
                "status must be ongoing, completed, or hiatus",
            ));
        }
        params.push(param("status", status));
    }
    let key = format!(
        "search:{trimmed}:{kind:?}:{lang}:{genre:?}:{status:?}:{page}:{per_page}",
        genre = query.genre,
        status = query.status
    );
    let payload = cached(&key, TTL_LIST, "/comic/search", &params).await?;
    Ok(cards_response(payload))
}

pub async fn suggest(Query(query): Query<ListQuery>) -> ApiResult<Json<Value>> {
    let term = query.q.clone().unwrap_or_default();
    let trimmed = term.trim();
    if trimmed.len() < 2 || trimmed.len() > 120 {
        return Err(ApiError::bad_request(
            "invalid_query",
            "search query must be between 2 and 120 characters",
        ));
    }
    let limit = query.limit.unwrap_or(6).clamp(1, 10);
    let params = vec![param("q", trimmed), param("limit", limit.to_string())];
    let key = format!("suggest:{trimmed}:{limit}");
    let payload = cached(&key, TTL_SUGGEST, "/comic/suggest", &params).await?;
    Ok(cards_response(payload))
}

pub async fn filters() -> ApiResult<Json<Value>> {
    let payload = cached("filters", TTL_FILTERS, "/comic/filters", &[]).await?;
    Ok(Json(json!({ "data": payload.body })))
}

fn is_missing(error: &ApiError) -> bool {
    error.is_missing_upstream()
}

pub async fn detail_payload(comic_id: &str) -> ApiResult<Option<ComicDetail>> {
    let params = vec![param("id", comic_id)];
    let key = format!("detail:{comic_id}");
    let payload = match cached(&key, TTL_DETAIL, "/comic/detail", &params).await {
        Ok(payload) => payload,
        Err(error) if is_missing(&error) => return Ok(None),
        Err(error) => return Err(error),
    };
    if payload.body.is_null() {
        return Ok(None);
    }
    Ok(normalize::comic_detail(&payload.body))
}

pub async fn detail(Path(id): Path<String>) -> ApiResult<Json<Value>> {
    let id = identifier_of(&id)?;
    match detail_payload(&id).await? {
        Some(detail) => Ok(Json(json!({ "data": detail }))),
        None => Err(ApiError::not_found("comic not found")),
    }
}

pub async fn chapter_index(id: &str, order: &str) -> ApiResult<Vec<Chapter>> {
    let key = format!("chapters:{id}:{order}");
    let params_base = vec![
        param("id", id),
        param("lang", "all"),
        param("order", order),
        param("per_page", "100"),
    ];
    let payload = crate::cache::get_or_load(&key, TTL_CHAPTERS, move || async move {
        let mut collected: Vec<Value> = Vec::new();
        let mut page = 1u32;
        loop {
            let mut params = params_base.clone();
            params.push(param("page", page.to_string()));
            let envelope = crate::omnify::client::fetch("/comic/chapters", &params).await?;
            let items = normalize::list_items(&envelope.data.unwrap_or(Value::Null));
            let reached_end = items.is_empty();
            collected.extend(items);
            let has_next = envelope
                .pagination
                .as_ref()
                .and_then(|pagination| pagination.get("has_next_page"))
                .and_then(Value::as_bool)
                .unwrap_or(false);
            if reached_end || !has_next || page >= 15 {
                break;
            }
            page += 1;
        }
        Ok(CachedPayload {
            body: Value::Array(collected),
            pagination: None,
        })
    })
    .await?;
    let items = payload.body.as_array().cloned().unwrap_or_default();
    Ok(items.iter().filter_map(normalize::chapter).collect())
}

pub async fn chapters(Path(id): Path<String>, Query(query): Query<ListQuery>) -> ApiResult<Json<Value>> {
    let id = identifier_of(&id)?;
    let order = match query.order.as_deref() {
        None => "desc".to_string(),
        Some(value) if ORDERS.contains(&value) => value.to_string(),
        Some(_) => return Err(ApiError::bad_request("invalid_order", "order must be asc or desc")),
    };
    let chapters = chapter_index(&id, &order).await?;
    let groups = normalize::chapter_groups_from(&chapters);
    let total: usize = groups.iter().map(|group| group.chapters.len()).sum();
    Ok(Json(json!({
        "data": {
            "groups": groups,
            "total": total
        }
    })))
}

pub async fn similar(Path(id): Path<String>) -> ApiResult<Json<Value>> {
    let id = identifier_of(&id)?;
    let params = vec![param("id", &id)];
    let key = format!("similar:{id}");
    let payload = cached(&key, TTL_DETAIL, "/comic/similar", &params).await?;
    Ok(cards_response(payload))
}

pub async fn read_chapter_payload(chapter_id: &str) -> ApiResult<Option<ReadChapter>> {
    let params = vec![param("id", chapter_id)];
    let key = format!("read:{chapter_id}");
    let payload = match cached(&key, TTL_READ, "/comic/read", &params).await {
        Ok(payload) => payload,
        Err(error) if is_missing(&error) => return Ok(None),
        Err(error) => return Err(error),
    };
    if payload.body.is_null() {
        return Ok(None);
    }
    Ok(normalize::read_chapter(&payload.body))
}

pub fn chapter_label(number: Option<f64>, title: &str) -> String {
    let trimmed = title.trim();
    if !trimmed.is_empty() {
        return trimmed.to_string();
    }
    match number.filter(|value| value.is_finite()) {
        Some(value) => {
            let rounded = (value * 100.0).round() / 100.0;
            if rounded == rounded.trunc() {
                format!("Chapter {}", rounded as i64)
            } else {
                format!("Chapter {rounded}")
            }
        }
        None => "Special Chapter".to_string(),
    }
}

fn neighbor_wire(id: &str, number: Option<f64>, lang: &str) -> Value {
    json!({
        "id": id,
        "label": chapter_label(number, ""),
        "lang": lang,
        "number": number
    })
}

fn chapter_wire(chapter: &Chapter) -> Value {
    neighbor_wire(&chapter.id, chapter.number, &chapter.lang)
}

fn language_order(lang: &str) -> (u8, String) {
    match lang {
        "en" => (0, lang.to_string()),
        "id" => (1, lang.to_string()),
        _ => (2, lang.to_string()),
    }
}

pub async fn chapter_groups(comic_id: &str, order: &str) -> ApiResult<Vec<ChapterGroup>> {
    let chapters = chapter_index(comic_id, order).await?;
    let _ = order;
    Ok(normalize::chapter_groups_from(&chapters))
}

#[derive(Deserialize)]
pub struct ReadQuery {
    pub comic_id: Option<String>,
    pub lang: Option<String>,
}

pub async fn read_chapter(
    Path(id): Path<String>,
    Query(query): Query<ReadQuery>,
) -> ApiResult<Json<Value>> {
    let id = identifier_of(&id)?;
    let chapter = match read_chapter_payload(&id).await? {
        Some(chapter) => chapter,
        None => return Err(ApiError::not_found("chapter not found")),
    };
    let comic_id = match query
        .comic_id
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        Some(value) => Some(identifier_of(value)?),
        None => None,
    };
    let Some(comic_id) = comic_id else {
        return Ok(Json(json!({ "data": chapter })));
    };
    let detail = detail_payload(&comic_id).await?;
    let groups = chapter_groups(&comic_id, "desc").await?;
    let requested = query
        .lang
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let active = groups
        .iter()
        .find(|group| group.chapters.iter().any(|entry| entry.id == id))
        .map(|group| group.lang.as_str())
        .or_else(|| requested.filter(|lang| groups.iter().any(|group| group.lang == **lang)))
        .or_else(|| groups.first().map(|group| group.lang.as_str()));
    let mut previous: Option<Value> = None;
    let mut next: Option<Value> = None;
    let mut position = json!({ "index": 0, "total": 0 });
    if let Some(lang) = active {
        let group = groups.iter().find(|group| group.lang == lang);
        if let Some(group) = group {
            let reading: Vec<&Chapter> = group.chapters.iter().rev().collect();
            if let Some(index) = reading.iter().position(|entry| entry.id == id) {
                if index > 0 {
                    previous = Some(chapter_wire(reading[index - 1]));
                }
                if index + 1 < reading.len() {
                    next = Some(chapter_wire(reading[index + 1]));
                }
                position = json!({ "index": index + 1, "total": reading.len() });
            }
        }
    }
    let fallback_lang = active.unwrap_or(chapter.lang.as_str());
    if previous.is_none() {
        previous = chapter
            .upstream_previous
            .as_ref()
            .map(|entry| neighbor_wire(&entry.id, entry.number, fallback_lang));
    }
    if next.is_none() {
        next = chapter
            .upstream_next
            .as_ref()
            .map(|entry| neighbor_wire(&entry.id, entry.number, fallback_lang));
    }
    let mut languages: Vec<String> = groups
        .iter()
        .filter(|group| !group.chapters.is_empty())
        .map(|group| group.lang.clone())
        .collect();
    languages.sort_by_key(|lang| language_order(lang));
    let reactions = crate::routes::reactions::counts_for("chapter", &id).await?;
    let comic = match detail {
        Some(detail) => json!({ "id": detail.id, "title": detail.title, "poster": detail.poster }),
        None => json!({ "id": comic_id, "title": null, "poster": null }),
    };
    Ok(Json(json!({
        "data": {
            "comic": comic,
            "chapter": chapter,
            "previous": previous,
            "next": next,
            "position": position,
            "languages": languages,
            "reactions": reactions
        }
    })))
}
