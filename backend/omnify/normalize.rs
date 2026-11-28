use super::types::{Chapter, ComicCard, ComicDetail, NameSlug, ReadChapter, ReadPage};
use serde_json::Value;
use time::{Duration, OffsetDateTime};

fn as_string(value: &Value) -> Option<String> {
    match value {
        Value::String(text) => Some(text.clone()),
        Value::Number(number) => Some(number.to_string()),
        _ => None,
    }
}

fn identifier(value: &Value) -> Option<String> {
    match value {
        Value::String(text) if !text.is_empty() => Some(text.clone()),
        Value::Number(number) => Some(number.to_string()),
        _ => None,
    }
}

fn as_f64(value: &Value) -> Option<f64> {
    match value {
        Value::Number(number) => number.as_f64(),
        Value::String(text) => text.parse::<f64>().ok(),
        _ => None,
    }
}

fn as_i64(value: &Value) -> Option<i64> {
    match value {
        Value::Number(number) => number.as_i64(),
        Value::String(text) => text.parse::<i64>().ok(),
        _ => None,
    }
}

fn poster_url(value: &Value) -> Option<String> {
    as_string(value).filter(|url| url.starts_with("https://premium.omnifylabs.sbs/"))
}

pub fn clean_synopsis(raw: &str) -> String {
    let normalized = raw.replace("\r\n", "\n").replace('\r', "\n");
    let mut lines: Vec<String> = Vec::new();
    for line in normalized.split('\n') {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            if !lines.last().map(|last| last.is_empty()).unwrap_or(true) {
                lines.push(String::new());
            }
            continue;
        }
        if trimmed.starts_with("(Source:") || trimmed.starts_with("(source:") {
            continue;
        }
        let kept: Vec<&str> = trimmed
            .split_whitespace()
            .filter(|token| {
                !token.starts_with("http://")
                    && !token.starts_with("https://")
                    && !token.starts_with("www.")
            })
            .collect();
        let joined = kept.join(" ");
        let cut = joined.find(" (Source:").or_else(|| joined.find(" (source:"));
        let final_line = match cut {
            Some(index) => joined[..index].trim_end().to_string(),
            None => joined,
        };
        if final_line.is_empty() {
            if !lines.last().map(|last| last.is_empty()).unwrap_or(true) {
                lines.push(String::new());
            }
            continue;
        }
        lines.push(final_line);
    }
    while lines.last().map(|last| last.is_empty()).unwrap_or(false) {
        lines.pop();
    }
    while lines.first().map(|first| first.is_empty()).unwrap_or(false) {
        lines.remove(0);
    }
    lines.join("\n")
}

pub fn relative_to_iso(label: &str) -> Option<String> {
    let trimmed = label.trim();
    if trimmed.is_empty() {
        return None;
    }
    let now = OffsetDateTime::now_utc();
    let lowered = trimmed.to_lowercase();
    if lowered == "today" || lowered == "just now" || lowered == "now" {
        return format_day(now);
    }
    let without_ago = lowered.strip_suffix(" ago").unwrap_or(&lowered);
    let mut chars = without_ago.chars();
    let mut digits = String::new();
    for character in chars.by_ref() {
        if character.is_ascii_digit() {
            digits.push(character);
        } else {
            break;
        }
    }
    let rest = without_ago[digits.len()..].trim_start();
    let amount: i64 = if digits.is_empty() {
        1
    } else {
        digits.parse().unwrap_or(1)
    };
    let unit = if rest.starts_with('m') {
        "minute"
    } else if rest.starts_with('h') {
        "hour"
    } else if rest.starts_with('d') {
        "day"
    } else if rest.starts_with('w') {
        "week"
    } else if rest.starts_with("month") {
        "month"
    } else if rest.starts_with('y') {
        "year"
    } else {
        return None;
    };
    let offset = match unit {
        "minute" => Duration::minutes(amount),
        "hour" => Duration::hours(amount),
        "day" => Duration::days(amount),
        "week" => Duration::days(amount * 7),
        "month" => Duration::days(amount * 30),
        _ => Duration::days(amount * 365),
    };
    format_day(now - offset)
}

fn format_day(day: OffsetDateTime) -> Option<String> {
    Some(format!(
        "{:04}-{:02}-{:02}",
        day.year(),
        day.month() as u8,
        day.day()
    ))
}

fn name_slug_list(value: &Value) -> Vec<NameSlug> {
    value
        .as_array()
        .map(|items| {
            items
                .iter()
                .filter_map(|item| {
                    Some(NameSlug {
                        name: as_string(item.get("name")?)?,
                        slug: as_string(item.get("slug")?)?,
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

fn string_list(value: &Value) -> Vec<String> {
    value
        .as_array()
        .map(|items| items.iter().filter_map(as_string).collect())
        .unwrap_or_default()
}

pub fn comic_card(value: &Value) -> Option<ComicCard> {
    let id = identifier(value.get("id")?)?;
    let title = as_string(value.get("title")?).unwrap_or_default();
    if title.is_empty() {
        return None;
    }
    let updated = value
        .get("chapter_updated_at")
        .and_then(as_string)
        .and_then(|label| relative_to_iso(&label));
    Some(ComicCard {
        id,
        title,
        kind: value
            .get("type")
            .and_then(as_string)
            .unwrap_or_else(|| "manga".to_string()),
        status: value.get("status").and_then(as_string),
        content_rating: value.get("content_rating").and_then(as_string),
        rating: as_f64(value.get("rating").unwrap_or(&Value::Null)).unwrap_or(0.0),
        poster: poster_url(value.get("poster").unwrap_or(&Value::Null)),
        synopsis: value
            .get("synopsis")
            .and_then(as_string)
            .map(|raw| clean_synopsis(&raw)),
        languages: string_list(value.get("languages").unwrap_or(&Value::Null)),
        latest_chapter: as_f64(value.get("latest_chapter").unwrap_or(&Value::Null)),
        updated_at: updated,
    })
}

pub fn comic_detail(value: &Value) -> Option<ComicDetail> {
    let card = comic_card(value)?;
    Some(ComicDetail {
        id: card.id,
        title: card.title,
        alt_titles: string_list(value.get("alt_titles").unwrap_or(&Value::Null)),
        kind: card.kind,
        status: card.status,
        content_rating: card.content_rating,
        year: as_i64(value.get("year").unwrap_or(&Value::Null)),
        rating: card.rating,
        rating_count: as_i64(value.get("rating_count").unwrap_or(&Value::Null)),
        follows_total: as_i64(value.get("follows_total").unwrap_or(&Value::Null)),
        poster: card.poster,
        synopsis: card.synopsis,
        authors: string_list(value.get("authors").unwrap_or(&Value::Null)),
        artists: string_list(value.get("artists").unwrap_or(&Value::Null)),
        genres: name_slug_list(value.get("genres").unwrap_or(&Value::Null)),
        tags: name_slug_list(value.get("tags").unwrap_or(&Value::Null)),
        languages: card.languages,
        latest_chapter: card.latest_chapter,
    })
}

pub fn chapter(value: &Value) -> Option<Chapter> {
    let id = identifier(value.get("id")?)?;
    let lang = value
        .get("language")
        .and_then(as_string)
        .unwrap_or_else(|| "en".to_string());
    let title = value.get("title").and_then(as_string).unwrap_or_default();
    Some(Chapter {
        id,
        number: as_f64(value.get("chapter").unwrap_or(&Value::Null)),
        volume: as_i64(value.get("volume").unwrap_or(&Value::Null)),
        title,
        lang,
        group: value
            .get("group")
            .and_then(|group| as_string(group.get("name").unwrap_or(&Value::Null))),
        date: value
            .get("uploaded_ago")
            .and_then(as_string)
            .and_then(|label| relative_to_iso(&label)),
        votes: as_i64(value.get("votes").unwrap_or(&Value::Null)),
    })
}

pub fn chapter_groups_from(chapters: &[Chapter]) -> Vec<super::types::ChapterGroup> {
    let mut by_lang: std::collections::BTreeMap<String, Vec<Chapter>> =
        std::collections::BTreeMap::new();
    let mut seen: std::collections::HashSet<(String, String)> = std::collections::HashSet::new();
    for item in chapters {
        if !seen.insert((item.lang.clone(), item.id.clone())) {
            continue;
        }
        by_lang
            .entry(item.lang.clone())
            .or_default()
            .push(item.clone());
    }
    by_lang
        .into_iter()
        .filter(|(_, chapters)| !chapters.is_empty())
        .map(|(lang, chapters)| super::types::ChapterGroup { lang, chapters })
        .collect()
}

fn neighbor(value: &Value) -> Option<super::types::UpstreamNeighbor> {
    Some(super::types::UpstreamNeighbor {
        id: identifier(value.get("id")?)?,
        number: as_f64(
            value
                .get("number")
                .or_else(|| value.get("chapter"))
                .unwrap_or(&Value::Null),
        ),
    })
}

pub fn read_chapter(value: &Value) -> Option<ReadChapter> {
    let chapter_id = identifier(value.get("chapter_id")?)?;
    let pages = value
        .get("pages")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| {
                    let url = poster_url(item.get("url")?)?;
                    Some(ReadPage {
                        page: as_i64(item.get("page").unwrap_or(&Value::Null)).unwrap_or(0),
                        url,
                        width: as_i64(item.get("width").unwrap_or(&Value::Null)),
                        height: as_i64(item.get("height").unwrap_or(&Value::Null)),
                    })
                })
                .collect::<Vec<ReadPage>>()
        })
        .unwrap_or_default();
    let total = as_i64(value.get("total_pages").unwrap_or(&Value::Null)).unwrap_or(pages.len() as i64);
    Some(ReadChapter {
        chapter_id,
        number: as_f64(value.get("chapter_number").unwrap_or(&Value::Null)),
        title: value.get("title").and_then(as_string).unwrap_or_default(),
        lang: value
            .get("language")
            .and_then(as_string)
            .unwrap_or_else(|| "en".to_string()),
        total_pages: total,
        pages,
        upstream_previous: value.get("prev_chapter").and_then(neighbor),
        upstream_next: value.get("next_chapter").and_then(neighbor),
    })
}

pub fn known_genre_slugs(data: &Value) -> std::collections::HashSet<String> {
    data.get("genres")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| as_string(item.get("slug")?))
                .collect()
        })
        .unwrap_or_default()
}

pub fn list_items(data: &Value) -> Vec<Value> {
    if let Some(items) = data.as_array() {
        return items.clone();
    }
    if let Some(items) = data.get("items").and_then(Value::as_array) {
        return items.clone();
    }
    if let Some(items) = data.get("list").and_then(Value::as_array) {
        return items.clone();
    }
    Vec::new()
}
