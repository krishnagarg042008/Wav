mod jam_relay;
mod library_offline;
mod native_features;
use base64::{engine::general_purpose, Engine as _};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{
    AppHandle, Emitter, Manager, State, WebviewUrl,
    WebviewWindowBuilder,
};

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct MusicTrack {
    pub id: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration: String,
    pub thumbnail: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct LyricsResult {
    pub synced_lyrics: Option<String>,
    pub plain_lyrics: Option<String>,
    pub track_name: Option<String>,
    pub artist_name: Option<String>,
    pub source: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ImportedTrackSeed {
    pub title: String,
    pub artist: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ImportedPlaylist {
    pub name: String,
    pub source: String,
    pub resolved: Vec<MusicTrack>,
    pub pending: Vec<ImportedTrackSeed>,
}
fn upscale_thumb(url: &str) -> String {
    if url.contains("googleusercontent.com") {
        if let Some(idx) = url.rfind("=w") {
            return format!("{}=w544-h544-l90-rj", &url[..idx]);
        }
        if let Some(idx) = url.rfind("=s") {
            return format!("{}=w544-h544-l90-rj", &url[..idx]);
        }
    }
    url.to_string()
}

fn is_duration_token(s: &str) -> bool {
    let parts: Vec<&str> = s.split(':').collect();
    if parts.len() < 2 || parts.len() > 3 {
        return false;
    }
    parts
        .iter()
        .all(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit()))
}

fn parse_subtitle_runs(runs: Option<&Vec<Value>>) -> (String, String, String) {
    let mut parts: Vec<String> = Vec::new();
    if let Some(arr) = runs {
        for r in arr {
            if let Some(t) = r.get("text").and_then(|v| v.as_str()) {
                let clean = t.trim();
                if clean.is_empty()
                    || clean == "•"
                    || clean == "·"
                    || clean == ","
                    || clean == "&"
                    || clean.eq_ignore_ascii_case("Song")
                    || clean.eq_ignore_ascii_case("Video")
                    || clean.eq_ignore_ascii_case("Single")
                    || clean.eq_ignore_ascii_case("EP")
                    || clean.contains("plays")
                    || clean.contains("views")
                {
                    continue;
                }
                parts.push(clean.to_string());
            }
        }
    }

    let mut duration = String::new();
    let mut text_parts: Vec<String> = Vec::new();
    for p in parts {
        if duration.is_empty() && is_duration_token(&p) {
            duration = p;
        } else {
            text_parts.push(p);
        }
    }

    let artist = text_parts
        .first()
        .cloned()
        .unwrap_or_else(|| "Unknown Artist".to_string());
    let album = if text_parts.len() >= 2 {
        text_parts.last().cloned().unwrap_or_default()
    } else {
        String::new()
    };

    (artist, album, duration)
}

fn best_thumb_from_array(arr: Option<&Vec<Value>>, video_id: &str) -> String {
    if let Some(list) = arr {
        if let Some(url) = list
            .last()
            .and_then(|v| v.get("url"))
            .and_then(|v| v.as_str())
        {
            return upscale_thumb(url);
        }
    }
    format!("https://i.ytimg.com/vi/{}/hqdefault.jpg", video_id)
}

fn collect_ytm_items(
    val: &Value,
    out: &mut Vec<MusicTrack>,
    seen: &mut HashSet<String>,
    limit: usize,
) {
    if out.len() >= limit {
        return;
    }

    if let Some(obj) = val.as_object() {
        if let Some(item) = obj.get("musicResponsiveListItemRenderer") {
            let video_id = item
                .pointer("/playlistItemData/videoId")
                .or_else(|| {
                    item.pointer("/overlay/musicItemThumbnailOverlayRenderer/content/musicPlayButtonRenderer/playNavigationEndpoint/watchEndpoint/videoId")
                })
                .or_else(|| {
                    item.pointer("/flexColumns/0/musicResponsiveListItemFlexColumnRenderer/text/runs/0/navigationEndpoint/watchEndpoint/videoId")
                })
                .and_then(|v| v.as_str())
                .unwrap_or("");

            if !video_id.is_empty() && !seen.contains(video_id) {
                let title = item
                    .pointer("/flexColumns/0/musicResponsiveListItemFlexColumnRenderer/text/runs/0/text")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");

                if !title.is_empty() {
                    let sub_runs = item
                        .pointer("/flexColumns/1/musicResponsiveListItemFlexColumnRenderer/text/runs")
                        .and_then(|v| v.as_array());
                    let (artist, album, mut duration) = parse_subtitle_runs(sub_runs);

                    if duration.is_empty() {
                        duration = item
                            .pointer("/fixedColumns/0/musicResponsiveListItemFixedColumnRenderer/text/runs/0/text")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                    }

                    let thumbs = item
                        .pointer("/thumbnail/musicThumbnailRenderer/thumbnail/thumbnails")
                        .and_then(|v| v.as_array());
                    let thumbnail = best_thumb_from_array(thumbs, video_id);

                    seen.insert(video_id.to_string());
                    out.push(MusicTrack {
                        id: video_id.to_string(),
                        title: title.to_string(),
                        artist,
                        album,
                        duration,
                        thumbnail,
                    });
                }
            }
            return;
        }

        if let Some(card) = obj.get("musicTwoRowItemRenderer") {
            let video_id = card
                .pointer("/navigationEndpoint/watchEndpoint/videoId")
                .or_else(|| {
                    card.pointer("/thumbnailOverlay/musicItemThumbnailOverlayRenderer/content/musicPlayButtonRenderer/playNavigationEndpoint/watchEndpoint/videoId")
                })
                .and_then(|v| v.as_str())
                .unwrap_or("");

            if !video_id.is_empty() && !seen.contains(video_id) {
                let title = card
                    .pointer("/title/runs/0/text")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                if !title.is_empty() {
                    let sub_runs = card.pointer("/subtitle/runs").and_then(|v| v.as_array());
                    let (artist, album, duration) = parse_subtitle_runs(sub_runs);
                    let thumbs = card
                        .pointer("/thumbnailRenderer/musicThumbnailRenderer/thumbnail/thumbnails")
                        .and_then(|v| v.as_array());
                    let thumbnail = best_thumb_from_array(thumbs, video_id);

                    seen.insert(video_id.to_string());
                    out.push(MusicTrack {
                        id: video_id.to_string(),
                        title: title.to_string(),
                        artist,
                        album,
                        duration,
                        thumbnail,
                    });
                }
            }
            return;
        }

        if let Some(panel) = obj.get("playlistPanelVideoRenderer") {
            let video_id = panel.get("videoId").and_then(|v| v.as_str()).unwrap_or("");
            if !video_id.is_empty() && !seen.contains(video_id) {
                let title = panel
                    .pointer("/title/runs/0/text")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                if !title.is_empty() {
                    let sub_runs = panel
                        .pointer("/longBylineText/runs")
                        .or_else(|| panel.pointer("/shortBylineText/runs"))
                        .and_then(|v| v.as_array());
                    let (artist, album, _) = parse_subtitle_runs(sub_runs);
                    let duration = panel
                        .pointer("/lengthText/runs/0/text")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    let thumbs = panel
                        .pointer("/thumbnail/thumbnails")
                        .and_then(|v| v.as_array());
                    let thumbnail = best_thumb_from_array(thumbs, video_id);

                    seen.insert(video_id.to_string());
                    out.push(MusicTrack {
                        id: video_id.to_string(),
                        title: title.to_string(),
                        artist,
                        album,
                        duration,
                        thumbnail,
                    });
                }
            }
            return;
        }

        for v in obj.values() {
            collect_ytm_items(v, out, seen, limit);
        }
    } else if let Some(arr) = val.as_array() {
        for v in arr {
            collect_ytm_items(v, out, seen, limit);
        }
    }
}

fn ytm_context() -> Value {
    json!({
        "client": {
            "clientName": "WEB_REMIX",
            "clientVersion": "1.20250115.01.00",
            "hl": "en",
            "gl": "IN"
        }
    })
}

async fn ytm_post(endpoint: &str, body: Value) -> Result<Value, String> {
    let client = shared_http_client();
    let url = format!(
        "https://music.youtube.com/youtubei/v1/{}?prettyPrint=false",
        endpoint
    );
    let res = client
        .post(&url)
        .header("Content-Type", "application/json")
        .header("Origin", "https://music.youtube.com")
        .header("Referer", "https://music.youtube.com/")
        .header(
            "User-Agent",
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        )
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Network error: {}", e))?;

    if !res.status().is_success() {
        return Err(format!("YT Music HTTP {}", res.status()));
    }

    res.json::<Value>()
        .await
        .map_err(|e| format!("Parse error: {}", e))
}

fn clean_track_meta(input: &str) -> String {
    let mut out = String::new();
    let mut depth_paren = 0usize;
    let mut depth_bracket = 0usize;
    for ch in input.chars() {
        match ch {
            '(' => depth_paren += 1,
            ')' => depth_paren = depth_paren.saturating_sub(1),
            '[' => depth_bracket += 1,
            ']' => depth_bracket = depth_bracket.saturating_sub(1),
            '|' => break,
            _ if depth_paren == 0 && depth_bracket == 0 => out.push(ch),
            _ => {}
        }
    }
    out.split(" - ")
        .next()
        .unwrap_or(&out)
        .replace("feat.", "")
        .replace("ft.", "")
        .trim()
        .to_string()
}

fn decode_html_entities(s: &str) -> String {
    let basic = s
        .replace("&amp;", "&")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&#x27;", "'")
        .replace("&apos;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace('\u{00a0}', " ");

    // Decode remaining numeric entities (e.g. &#8217;, &#x2019;)
    let mut out = String::with_capacity(basic.len());
    let mut rest = basic.as_str();
    while let Some(start) = rest.find("&#") {
        out.push_str(&rest[..start]);
        let after = &rest[start + 2..];
        if let Some(semi) = after.find(';') {
            if semi > 0 && semi <= 10 {
                let code_str = &after[..semi];
                let parsed = if let Some(hex) = code_str
                    .strip_prefix('x')
                    .or_else(|| code_str.strip_prefix('X'))
                {
                    u32::from_str_radix(hex, 16).ok()
                } else {
                    code_str.parse::<u32>().ok()
                };
                if let Some(ch) = parsed.and_then(char::from_u32) {
                    out.push(ch);
                    rest = &after[semi + 1..];
                    continue;
                }
            }
        }
        out.push_str("&#");
        rest = after;
    }
    out.push_str(rest);
    out
}

fn extract_query_param(url: &str, key: &str) -> Option<String> {
    let parsed = tauri::Url::parse(url).ok()?;
    for (k, v) in parsed.query_pairs() {
        if k == key && !v.is_empty() {
            return Some(v.into_owned());
        }
    }
    None
}

fn extract_script_json<'a>(html: &'a str, marker: &str) -> Option<&'a str> {
    let start_idx = html.find(marker)?;
    let after_marker = &html[start_idx..];
    let gt_idx = after_marker.find('>')?;
    let content_start = &after_marker[gt_idx + 1..];
    let end_idx = content_start.find("</script>")?;
    Some(content_start[..end_idx].trim())
}

fn find_ytm_playlist_title(val: &Value) -> Option<String> {
    if let Some(obj) = val.as_object() {
        for key in [
            "musicResponsiveHeaderRenderer",
            "musicDetailHeaderRenderer",
            "microformatDataRenderer",
        ] {
            if let Some(hdr) = obj.get(key) {
                if let Some(t) = hdr
                    .pointer("/title/runs/0/text")
                    .or_else(|| hdr.get("title"))
                    .and_then(|v| v.as_str())
                {
                    let clean = t.trim();
                    if !clean.is_empty() {
                        return Some(clean.to_string());
                    }
                }
            }
        }
        for v in obj.values() {
            if let Some(found) = find_ytm_playlist_title(v) {
                return Some(found);
            }
        }
    } else if let Some(arr) = val.as_array() {
        for v in arr {
            if let Some(found) = find_ytm_playlist_title(v) {
                return Some(found);
            }
        }
    }
    None
}

fn collect_apple_tracks_from_json(
    val: &Value,
    out: &mut Vec<ImportedTrackSeed>,
    seen: &mut HashSet<String>,
) {
    if out.len() >= 100 {
        return;
    }
    if let Some(obj) = val.as_object() {
        // Apple Music serialized-server-data track lockups
        let kind_is_song = val
            .pointer("/contentDescriptor/kind")
            .and_then(|v| v.as_str())
            .map(|k| k == "song")
            .unwrap_or(false)
            || val
                .pointer("/playAction/actionMetrics/data/0/fields/kind")
                .and_then(|v| v.as_str())
                .map(|k| k == "song")
                .unwrap_or(false)
            || obj
                .get("itemKind")
                .and_then(|v| v.as_str())
                .map(|k| k == "song")
                .unwrap_or(false);

        if kind_is_song {
            if let Some(title) = obj.get("title").and_then(|v| v.as_str()) {
                let artist = val
                    .pointer("/subtitleLinks/0/title")
                    .or_else(|| obj.get("artistName"))
                    .or_else(|| obj.get("tertiaryTitle"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                let key = format!("{}|{}", title.to_lowercase(), artist.to_lowercase());
                if !title.trim().is_empty() && seen.insert(key) {
                    out.push(ImportedTrackSeed {
                        title: decode_html_entities(title.trim()),
                        artist: decode_html_entities(artist.trim()),
                    });
                }
            }
        }

        // Apple Music API attributes style
        if let Some(attrs) = obj.get("attributes").and_then(|v| v.as_object()) {
            let is_song = obj
                .get("type")
                .and_then(|v| v.as_str())
                .map(|t| t == "songs")
                .unwrap_or(false);
            if is_song {
                if let Some(title) = attrs.get("name").and_then(|v| v.as_str()) {
                    let artist = attrs
                        .get("artistName")
                        .and_then(|v| v.as_str())
                        .unwrap_or("");
                    let key = format!("{}|{}", title.to_lowercase(), artist.to_lowercase());
                    if !title.trim().is_empty() && seen.insert(key) {
                        out.push(ImportedTrackSeed {
                            title: decode_html_entities(title.trim()),
                            artist: decode_html_entities(artist.trim()),
                        });
                    }
                }
            }
        }

        for v in obj.values() {
            collect_apple_tracks_from_json(v, out, seen);
        }
    } else if let Some(arr) = val.as_array() {
        for v in arr {
            collect_apple_tracks_from_json(v, out, seen);
        }
    }
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct SearchSuggestions {
    pub queries: Vec<String>,
    pub tracks: Vec<MusicTrack>,
}

fn collect_ytm_suggestions(val: &Value, out: &mut Vec<String>, seen: &mut HashSet<String>) {
    if out.len() >= 6 {
        return;
    }
    if let Some(obj) = val.as_object() {
        if let Some(sr) = obj.get("searchSuggestionRenderer") {
            if let Some(runs) = sr.pointer("/suggestion/runs").and_then(|v| v.as_array()) {
                let text: String = runs
                    .iter()
                    .filter_map(|r| r.get("text").and_then(|t| t.as_str()))
                    .collect();
                let clean = text.trim();
                if !clean.is_empty() && seen.insert(clean.to_lowercase()) {
                    out.push(clean.to_string());
                }
            }
            return;
        }
        for v in obj.values() {
            collect_ytm_suggestions(v, out, seen);
        }
    } else if let Some(arr) = val.as_array() {
        for v in arr {
            collect_ytm_suggestions(v, out, seen);
        }
    }
}

#[tauri::command]
async fn get_search_suggestions(query: String) -> Result<SearchSuggestions, String> {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return Ok(SearchSuggestions {
            queries: vec![],
            tracks: vec![],
        });
    }

    let mut queries: Vec<String> = Vec::new();
    let mut seen_q: HashSet<String> = HashSet::new();
    let mut tracks: Vec<MusicTrack> = Vec::new();
    let mut seen_ids: HashSet<String> = HashSet::new();

    // 1. Official YouTube Music live suggestions (text queries + direct songs)
    let body = json!({
        "context": ytm_context(),
        "input": trimmed
    });
    if let Ok(data) = ytm_post("music/get_search_suggestions", body).await {
        collect_ytm_suggestions(&data, &mut queries, &mut seen_q);
        collect_ytm_items(&data, &mut tracks, &mut seen_ids, 4);
    }

    // 2. Ultra-fast YouTube suggest fallback if YT Music returned fewer text items
    if queries.len() < 4 {
        let client = fast_http_client();
        if let Ok(res) = client
            .get("https://suggestqueries.google.com/complete/search")
            .header("User-Agent", "Mozilla/5.0")
            .query(&[
                ("client", "firefox"),
                ("ds", "yt"),
                ("hl", "en"),
                ("gl", "IN"),
                ("q", trimmed),
            ])
            .send()
            .await
        {
            if let Ok(v) = res.json::<Value>().await {
                if let Some(arr) = v.get(1).and_then(|x| x.as_array()) {
                    for item in arr {
                        if queries.len() >= 6 {
                            break;
                        }
                        if let Some(s) = item.as_str() {
                            let clean = s.trim();
                            if !clean.is_empty() && seen_q.insert(clean.to_lowercase()) {
                                queries.push(clean.to_string());
                            }
                        }
                    }
                }
            }
        }
    }

    Ok(SearchSuggestions { queries, tracks })
}

#[tauri::command]
async fn search_yt_music(query: String) -> Result<Vec<MusicTrack>, String> {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return Ok(vec![]);
    }

    let body = json!({
        "context": ytm_context(),
        "query": trimmed,
        "params": "EgWKAQIIAWoKEAMQBBAJEAoQBQ%3D%3D"
    });

    let mut tracks = Vec::new();
    let mut seen = HashSet::new();

    if let Ok(data) = ytm_post("search", body).await {
        collect_ytm_items(&data, &mut tracks, &mut seen, 20);
    }

    if tracks.is_empty() {
        let fallback_body = json!({
            "context": ytm_context(),
            "query": trimmed
        });
        let data = ytm_post("search", fallback_body).await?;
        collect_ytm_items(&data, &mut tracks, &mut seen, 20);
    }

    Ok(tracks)
}

#[tauri::command]
async fn match_yt_music_track(title: String, artist: String) -> Result<Option<MusicTrack>, String> {
    let q = format!("{} {}", clean_track_meta(&title), clean_track_meta(&artist))
        .trim()
        .to_string();
    if q.is_empty() {
        return Ok(None);
    }
    let res = search_yt_music(q).await?;
    Ok(res.into_iter().next())
}

#[tauri::command]
async fn import_playlist_url(url: String) -> Result<ImportedPlaylist, String> {
    let trimmed = url.trim();
    let parsed_url = tauri::Url::parse(trimmed)
        .map_err(|_| "Valid playlist URL paste karo.".to_string())?;
    if parsed_url.scheme() != "https" && parsed_url.scheme() != "http" {
        return Err("Sirf http/https playlist links supported hain.".to_string());
    }
    let host = parsed_url.host_str().unwrap_or("").to_lowercase();
    let client = shared_http_client();

    // 1. YouTube Music / YouTube Playlist
    if host == "youtube.com" || host.ends_with(".youtube.com") || host == "youtu.be" {
        let list_id: String = extract_query_param(trimmed, "list")
            .map(|s| {
                s.chars()
                    .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
                    .collect()
            })
            .filter(|s: &String| !s.is_empty())
            .ok_or_else(|| "Valid YouTube / YT Music playlist URL paste karo (list=... missing).".to_string())?;
        let browse_id = if list_id.starts_with("VL") {
            list_id
        } else {
            format!("VL{}", list_id)
        };

        let body = json!({
            "context": ytm_context(),
            "browseId": browse_id
        });
        let data = ytm_post("browse", body).await?;
        let name = find_ytm_playlist_title(&data)
            .unwrap_or_else(|| "YouTube Music Playlist".to_string());

        let mut tracks = Vec::new();
        let mut seen = HashSet::new();
        collect_ytm_items(&data, &mut tracks, &mut seen, 100);

        if tracks.is_empty() {
            return Err("Is YT Music playlist me public tracks nahi mile.".to_string());
        }

        return Ok(ImportedPlaylist {
            name,
            source: "YouTube Music".to_string(),
            resolved: tracks,
            pending: vec![],
        });
    }

    // 2. Spotify Playlist (Public Embed JSON)
    if host == "open.spotify.com" || host == "spotify.com" || host.ends_with(".spotify.com") {
        let playlist_id: String = trimmed
            .split("/playlist/")
            .nth(1)
            .map(|s| s.split(&['?', '/', '#'][..]).next().unwrap_or(""))
            .map(|s| s.chars().filter(|c| c.is_ascii_alphanumeric()).collect())
            .filter(|s: &String| !s.is_empty())
            .ok_or_else(|| "Valid Spotify playlist link paste karo (open.spotify.com/playlist/...).".to_string())?;

        let embed_url = format!("https://open.spotify.com/embed/playlist/{}", playlist_id);
        let html_res = client
            .get(&embed_url)
            .header(
                "User-Agent",
                "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
            )
            .send()
            .await
            .map_err(|e| format!("Spotify fetch failed: {}", e))?;
        if !html_res.status().is_success() {
            return Err(format!("Spotify HTTP {}", html_res.status()));
        }
        let html = html_res.text()
            .await
            .map_err(|e| format!("Spotify read failed: {}", e))?;

        let json_str = extract_script_json(&html, "id=\"__NEXT_DATA__\"")
            .ok_or_else(|| "Spotify playlist private hai ya load nahi hui.".to_string())?;
        let data: Value = serde_json::from_str(json_str)
            .map_err(|e| format!("Spotify JSON parse error: {}", e))?;

        let entity = data
            .pointer("/props/pageProps/state/data/entity")
            .ok_or_else(|| "Spotify playlist tracks nahi mile (make sure playlist Public ho).".to_string())?;

        let name = entity
            .get("name")
            .or_else(|| entity.get("title"))
            .and_then(|v| v.as_str())
            .map(decode_html_entities)
            .unwrap_or_else(|| "Spotify Playlist".to_string());

        let mut pending = Vec::new();
        if let Some(list) = entity.get("trackList").and_then(|v| v.as_array()) {
            for item in list.iter().take(100) {
                let title = item.get("title").and_then(|v| v.as_str()).unwrap_or("");
                let artist = item.get("subtitle").and_then(|v| v.as_str()).unwrap_or("");
                if !title.trim().is_empty() {
                    pending.push(ImportedTrackSeed {
                        title: decode_html_entities(title.trim()),
                        artist: decode_html_entities(artist.trim()),
                    });
                }
            }
        }

        if pending.is_empty() {
            return Err("Spotify playlist me koi tracks nahi mile.".to_string());
        }

        return Ok(ImportedPlaylist {
            name,
            source: "Spotify".to_string(),
            resolved: vec![],
            pending,
        });
    }

    // 3. Apple Music Playlist (Public Web Metadata + Serialized Server Data)
    if host == "music.apple.com" {
        let html_res = client
            .get(trimmed)
            .header(
                "User-Agent",
                "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
            )
            .header("Accept-Language", "en-US,en;q=0.9")
            .send()
            .await
            .map_err(|e| format!("Apple Music fetch failed: {}", e))?;
        if !html_res.status().is_success() {
            return Err(format!("Apple Music HTTP {}", html_res.status()));
        }
        let html = html_res.text()
            .await
            .map_err(|e| format!("Apple Music read failed: {}", e))?;

        let mut name = "Apple Music Playlist".to_string();
        let mut pending = Vec::new();
        let mut seen = HashSet::new();

        // Strategy A: schema:music-playlist ld+json
        if let Some(ld_str) = extract_script_json(&html, "schema:music-playlist")
            .or_else(|| extract_script_json(&html, "application/ld+json"))
        {
            if let Ok(ld) = serde_json::from_str::<Value>(ld_str) {
                if let Some(n) = ld.get("name").and_then(|v| v.as_str()) {
                    if !n.trim().is_empty() {
                        name = decode_html_entities(n.trim());
                    }
                }
                if let Some(tracks) = ld.get("track").and_then(|v| v.as_array()) {
                    for t in tracks.iter().take(100) {
                        let title = t.get("name").and_then(|v| v.as_str()).unwrap_or("");
                        let artist = t
                            .pointer("/byArtist/0/name")
                            .or_else(|| t.pointer("/byArtist/name"))
                            .or_else(|| t.pointer("/author/name"))
                            .and_then(|v| v.as_str())
                            .unwrap_or("");
                        let key = format!("{}|{}", title.to_lowercase(), artist.to_lowercase());
                        if !title.trim().is_empty() && seen.insert(key) {
                            pending.push(ImportedTrackSeed {
                                title: decode_html_entities(title.trim()),
                                artist: decode_html_entities(artist.trim()),
                            });
                        }
                    }
                }
            }
        }

        // Strategy B: serialized-server-data JSON
        if pending.is_empty() {
            if let Some(s_str) = extract_script_json(&html, "id=\"serialized-server-data\"") {
                if let Ok(sv) = serde_json::from_str::<Value>(s_str) {
                    collect_apple_tracks_from_json(&sv, &mut pending, &mut seen);
                }
            }
        }

        // Fallback playlist title from <title>
        if name == "Apple Music Playlist" {
            if let Some(start) = html.find("<title>") {
                if let Some(end) = html[start + 7..].find("</title>") {
                    let raw = &html[start + 7..start + 7 + end];
                    let clean = raw
                        .replace(" - Apple Music", "")
                        .replace(" on Apple Music", "");
                    if !clean.trim().is_empty() {
                        name = decode_html_entities(clean.trim());
                    }
                }
            }
        }

        if pending.is_empty() {
            return Err(
                "Apple Music playlist se tracks read nahi hue (make sure public playlist URL ho)."
                    .to_string(),
            );
        }

        return Ok(ImportedPlaylist {
            name,
            source: "Apple Music".to_string(),
            resolved: vec![],
            pending,
        });
    }

    Err("Spotify, Apple Music, ya YouTube Music ka playlist link paste karo.".to_string())
}

#[tauri::command]
async fn translate_lyrics(lines: Vec<String>, target: String) -> Result<Vec<String>, String> {
    if lines.is_empty() {
        return Ok(vec![]);
    }

    let client = shared_http_client();
    let tl = if target == "en" { "en" } else { "hi" };
    let mut output: Vec<String> = Vec::with_capacity(lines.len());

    // Batch in chunks of 8 lines to keep GET URL short and preserve 1-to-1 line alignment
    for chunk in lines.chunks(8) {
        let joined = chunk.join("\n");
        let res = client
            .get("https://translate.googleapis.com/translate_a/single")
            .header("User-Agent", "Mozilla/5.0")
            .query(&[
                ("client", "gtx"),
                ("sl", "auto"),
                ("tl", tl),
                ("dt", "t"),
                ("q", joined.as_str()),
            ])
            .send()
            .await;

        let mut chunk_translated: Vec<String> = Vec::new();
        if let Ok(resp) = res {
            if let Ok(v) = resp.json::<Value>().await {
                if let Some(segs) = v.get(0).and_then(|x| x.as_array()) {
                    let mut combined = String::new();
                    for seg in segs {
                        if let Some(piece) = seg.get(0).and_then(|x| x.as_str()) {
                            combined.push_str(piece);
                        }
                    }
                    chunk_translated = combined.lines().map(|l| l.trim().to_string()).collect();
                }
            }
        }

        if chunk_translated.len() == chunk.len() {
            output.extend(chunk_translated);
        } else {
            // Preserve exact 1-to-1 sync alignment if Google merged/split a line
            for (i, orig) in chunk.iter().enumerate() {
                if let Some(t) = chunk_translated.get(i) {
                    if !t.is_empty() {
                        output.push(t.clone());
                        continue;
                    }
                }
                output.push(orig.clone());
            }
        }
    }

    Ok(output)
}

#[tauri::command]
async fn get_yt_music_home() -> Result<Vec<MusicTrack>, String> {
    let body = json!({
        "context": ytm_context(),
        "browseId": "FEmusic_home"
    });

    let mut tracks = Vec::new();
    let mut seen = HashSet::new();

    if let Ok(data) = ytm_post("browse", body).await {
        collect_ytm_items(&data, &mut tracks, &mut seen, 24);
    }

    if tracks.len() < 8 {
        if let Ok(extra) = search_yt_music("top hindi punjabi hits".to_string()).await {
            for t in extra {
                if seen.insert(t.id.clone()) {
                    tracks.push(t);
                }
            }
        }
    }

    Ok(tracks)
}

#[tauri::command]
async fn get_up_next(video_id: String) -> Result<Vec<MusicTrack>, String> {
    let body = json!({
        "context": ytm_context(),
        "videoId": video_id,
        "playlistId": format!("RDAMVM{}", video_id),
        "isAudioOnly": true,
        "enablePersistentPlaylistPanel": true
    });

    let data = ytm_post("next", body).await?;
    let mut tracks = Vec::new();
    let mut seen = HashSet::new();
    seen.insert(video_id);
    collect_ytm_items(&data, &mut tracks, &mut seen, 15);
    Ok(tracks)
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct LyricCandidate {
    pub id: String,
    pub track_name: String,
    pub artist_name: String,
    pub album_name: String,
    pub duration: f64,
    pub source: String,
    pub synced_lyrics: Option<String>,
    pub plain_lyrics: Option<String>,
}

// WAV_LIB_OPT_V1
// WAV_LIB_DEEP_FIX
static SHARED_HTTP_CLIENT: std::sync::OnceLock<reqwest::Client> = std::sync::OnceLock::new();
static FAST_HTTP_CLIENT: std::sync::OnceLock<reqwest::Client> = std::sync::OnceLock::new();

pub(crate) fn shared_http_client() -> reqwest::Client {
    SHARED_HTTP_CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .connect_timeout(std::time::Duration::from_secs(5))
                .timeout(std::time::Duration::from_secs(12))
                .pool_max_idle_per_host(8)
                .build()
                .expect("shared reqwest client init")
        })
        .clone()
}

fn fast_http_client() -> reqwest::Client {
    FAST_HTTP_CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .connect_timeout(std::time::Duration::from_secs(3))
                .timeout(std::time::Duration::from_secs(5))
                .pool_max_idle_per_host(8)
                .build()
                .unwrap_or_else(|_| shared_http_client())
        })
        .clone()
}

fn url_encode_part(input: &str) -> String {
    let mut out = String::new();
    for b in input.bytes() {
        if b.is_ascii_alphanumeric() || b == b'-' || b == b'_' || b == b'.' || b == b'~' {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{:02X}", b));
        }
    }
    out
}

fn has_lrc_timestamps(s: &str) -> bool {
    let mut hits = 0usize;
    for line in s.lines() {
        let b = line.as_bytes();
        let mut i = 0;
        while i + 5 < b.len() {
            if b[i] == b'[' {
                let mut j = i + 1;
                let mut d1 = 0;
                while j < b.len() && b[j].is_ascii_digit() && d1 < 2 {
                    j += 1;
                    d1 += 1;
                }
                if d1 >= 1
                    && j + 2 < b.len()
                    && b[j] == b':'
                    && b[j + 1].is_ascii_digit()
                    && b[j + 2].is_ascii_digit()
                {
                    hits += 1;
                    break;
                }
            }
            i += 1;
        }
        if hits >= 2 {
            return true;
        }
    }
    false
}

fn format_ms_to_lrc(ms: u64) -> String {
    let total_secs = ms / 1000;
    let mins = total_secs / 60;
    let secs = total_secs % 60;
    let centis = (ms % 1000) / 10;
    format!("[{:02}:{:02}.{:02}]", mins, secs, centis)
}

fn lyric_tokens(input: &str) -> HashSet<String> {
    const STOP: &[&str] = &[
        "from", "feat", "ft", "official", "video", "audio", "song", "full",
        "lyrical", "lyric", "lyrics", "music", "version", "remix", "hd", "4k",
        "records", "company", "india", "tseries", "zee", "sony", "tips",
        "saregama", "yrf", "unknown", "artist", "local", "lossless", "the",
        "and", "by", "in", "of",
    ];
    input
        .to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty() && w.chars().count() >= 2 && !STOP.contains(w))
        .map(|w| w.to_string())
        .collect()
}

fn is_label_or_generic_artist(artist: &str) -> bool {
    let low = artist.to_lowercase();
    [
        "music", "records", "t-series", "tseries", "zee", "sony", "saregama",
        "tips", "yrf", "unknown", "local lossless", "studio", "entertainment",
    ]
    .iter()
    .any(|k| low.contains(k))
}

fn primary_artist_name(artist: &str) -> String {
    let first = artist
        .split(&[',', '&', '•', '|'][..])
        .next()
        .unwrap_or(artist)
        .trim();
    clean_track_meta(first)
}

fn token_similarity(a: &HashSet<String>, b: &HashSet<String>) -> f64 {
    if a.is_empty() || b.is_empty() {
        return 0.0;
    }
    let mut matched = 0.0;
    for ta in a {
        let hit = b.contains(ta)
            || (ta.chars().count() >= 4
                && b.iter().any(|tb| {
                    tb.chars().count() >= 4
                        && (tb.starts_with(ta.as_str()) || ta.starts_with(tb.as_str()))
                }));
        if hit {
            matched += 1.0;
        }
    }
    let recall = matched / (a.len() as f64);
    let precision = matched / (b.len() as f64);
    0.72 * recall + 0.28 * precision
}

fn score_candidate_meta(
    cand_title: &str,
    cand_artist: &str,
    cand_duration: f64,
    has_synced: bool,
    q_title: &HashSet<String>,
    q_artist: &HashSet<String>,
    ignore_artist: bool,
    duration: f64,
) -> Option<f64> {
    let t_sim = token_similarity(q_title, &lyric_tokens(cand_title));
    if !q_title.is_empty() && t_sim < 0.48 {
        return None;
    }

    let a_sim = if ignore_artist || q_artist.is_empty() {
        0.5
    } else {
        token_similarity(q_artist, &lyric_tokens(cand_artist))
    };

    let mut score = t_sim * 80.0 + a_sim * 45.0;
    if !ignore_artist && !q_artist.is_empty() && a_sim < 0.15 {
        score -= 38.0;
    }
    if has_synced {
        score += 28.0;
    }
    if duration > 15.0 && cand_duration > 10.0 {
        let diff = (cand_duration - duration).abs();
        if diff <= 4.0 {
            score += 32.0;
        } else if diff <= 10.0 {
            score += 15.0;
        } else if diff > 35.0 {
            score -= 55.0;
        } else if diff > 20.0 {
            score -= 22.0;
        }
    }

    if score < 52.0 {
        return None;
    }
    Some(score)
}

// ---------- Source: YouTube Music Timed + Official Plain Lyrics ----------

fn find_ytm_lyrics_browse_id(val: &Value) -> Option<String> {
    if let Some(obj) = val.as_object() {
        if let Some(id) = obj.get("browseId").and_then(|v| v.as_str()) {
            if id.starts_with("MPLYt_") {
                return Some(id.to_string());
            }
        }
        for v in obj.values() {
            if let Some(found) = find_ytm_lyrics_browse_id(v) {
                return Some(found);
            }
        }
    } else if let Some(arr) = val.as_array() {
        for v in arr {
            if let Some(found) = find_ytm_lyrics_browse_id(v) {
                return Some(found);
            }
        }
    }
    None
}

fn collect_ytm_timed_lyrics(val: &Value, out: &mut Vec<(u64, String)>) {
    if let Some(obj) = val.as_object() {
        if let Some(arr) = obj.get("timedLyricsData").and_then(|v| v.as_array()) {
            for item in arr {
                let line = item
                    .get("lyricLine")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim();
                let ms = item
                    .pointer("/cueRange/startTimeMilliseconds")
                    .and_then(|v| {
                        v.as_u64()
                            .or_else(|| v.as_str().and_then(|s| s.parse::<u64>().ok()))
                    });
                if !line.is_empty() {
                    if let Some(start_ms) = ms {
                        out.push((start_ms, line.to_string()));
                    }
                }
            }
            if !out.is_empty() {
                return;
            }
        }
        for v in obj.values() {
            collect_ytm_timed_lyrics(v, out);
        }
    } else if let Some(arr) = val.as_array() {
        for v in arr {
            collect_ytm_timed_lyrics(v, out);
        }
    }
}

fn find_ytm_lyrics_text(val: &Value) -> Option<String> {
    if let Some(obj) = val.as_object() {
        if let Some(shelf) = obj.get("musicDescriptionShelfRenderer") {
            if let Some(txt) = shelf
                .pointer("/description/runs/0/text")
                .and_then(|v| v.as_str())
            {
                let clean = txt.trim();
                if !clean.is_empty() {
                    return Some(clean.to_string());
                }
            }
        }
        for v in obj.values() {
            if let Some(found) = find_ytm_lyrics_text(v) {
                return Some(found);
            }
        }
    } else if let Some(arr) = val.as_array() {
        for v in arr {
            if let Some(found) = find_ytm_lyrics_text(v) {
                return Some(found);
            }
        }
    }
    None
}

async fn fetch_ytm_lyrics(video_id: &str) -> (Option<String>, Option<String>) {
    let next_body = json!({
        "context": ytm_context(),
        "videoId": video_id
    });
    let next_data = match ytm_post("next", next_body).await {
        Ok(d) => d,
        Err(_) => return (None, None),
    };
    let browse_id = match find_ytm_lyrics_browse_id(&next_data) {
        Some(id) => id,
        None => return (None, None),
    };

    // 1. Try ANDROID_MUSIC context first (returns official synced timedLyricsData!)
    let client = fast_http_client();
    let android_body = json!({
        "context": {
            "client": {
                "clientName": "ANDROID_MUSIC",
                "clientVersion": "7.21.50",
                "androidSdkVersion": 34,
                "hl": "en",
                "gl": "IN"
            }
        },
        "browseId": browse_id
    });

    if let Ok(res) = client
        .post("https://music.youtube.com/youtubei/v1/browse?prettyPrint=false")
        .header("Content-Type", "application/json")
        .header("User-Agent", "com.google.android.apps.youtube.music/7.21.50 (Linux; U; Android 14) gzip")
        .json(&android_body)
        .send()
        .await
    {
        if let Ok(data) = res.json::<Value>().await {
            let mut timed: Vec<(u64, String)> = Vec::new();
            collect_ytm_timed_lyrics(&data, &mut timed);
            if timed.len() >= 2 {
                timed.sort_by_key(|(ms, _)| *ms);
                let lrc = timed
                    .into_iter()
                    .map(|(ms, line)| format!("{} {}", format_ms_to_lrc(ms), line))
                    .collect::<Vec<_>>()
                    .join("\n");
                return (Some(lrc), None);
            }
            if let Some(plain) = find_ytm_lyrics_text(&data) {
                return (None, Some(plain));
            }
        }
    }

    // 2. Fallback to WEB_REMIX plain official lyrics
    let web_body = json!({
        "context": ytm_context(),
        "browseId": browse_id
    });
    if let Ok(data) = ytm_post("browse", web_body).await {
        if let Some(plain) = find_ytm_lyrics_text(&data) {
            return (None, Some(plain));
        }
    }

    (None, None)
}

// ---------- Source: KuGou Synced LRC ----------

async fn fetch_kugou_lrc_by_id(client: &reqwest::Client, id: &str, accesskey: &str) -> Option<String> {
    let res = client
        .get("https://lyrics.kugou.com/download")
        .header("User-Agent", "Mozilla/5.0")
        .query(&[
            ("ver", "1"),
            ("client", "pc"),
            ("id", id),
            ("accesskey", accesskey),
            ("fmt", "lrc"),
            ("charset", "utf8"),
        ])
        .send()
        .await
        .ok()?;
    let v: Value = res.json().await.ok()?;
    let b64 = v.get("content").and_then(|x| x.as_str())?;
    let bytes = general_purpose::STANDARD.decode(b64.trim()).ok()?;
    let text = String::from_utf8(bytes).ok()?;
    if has_lrc_timestamps(&text) {
        Some(text)
    } else {
        None
    }
}

async fn fetch_kugou_synced(
    client: &reqwest::Client,
    clean_title: &str,
    primary_artist: &str,
    q_title: &HashSet<String>,
    q_artist: &HashSet<String>,
    ignore_artist: bool,
    duration: f64,
) -> Option<(String, String, String)> {
    let keyword = if !primary_artist.is_empty() && !ignore_artist {
        format!("{} - {}", clean_title, primary_artist)
    } else {
        clean_title.to_string()
    };

    let mut params: Vec<(&str, String)> = vec![
        ("ver", "1".to_string()),
        ("man", "yes".to_string()),
        ("client", "pc".to_string()),
        ("keyword", keyword),
    ];
    if duration.is_finite() && duration > 15.0 {
        params.push(("duration", ((duration * 1000.0).round() as u64).to_string()));
    }

    let res = client
        .get("https://lyrics.kugou.com/search")
        .header("User-Agent", "Mozilla/5.0")
        .query(&params)
        .send()
        .await
        .ok()?;
    let v: Value = res.json().await.ok()?;
    let cands = v.get("candidates").and_then(|x| x.as_array())?;

    let mut best: Option<(f64, String, String, String, String)> = None;
    for c in cands.iter().take(10) {
        let song = c.get("song").and_then(|x| x.as_str()).unwrap_or("");
        let singer = c.get("singer").and_then(|x| x.as_str()).unwrap_or("");
        let dur_sec = c
            .get("duration")
            .and_then(|x| x.as_f64())
            .map(|ms| ms / 1000.0)
            .unwrap_or(0.0);
        let id = c
            .get("id")
            .and_then(|x| x.as_str().map(|s| s.to_string()).or_else(|| x.as_i64().map(|n| n.to_string())));
        let key = c.get("accesskey").and_then(|x| x.as_str());

        if let (Some(id_s), Some(ak)) = (id, key) {
            if let Some(sc) = score_candidate_meta(
                song,
                singer,
                dur_sec,
                true,
                q_title,
                q_artist,
                ignore_artist,
                duration,
            ) {
                if sc >= 85.0 && best.as_ref().map(|b| sc > b.0).unwrap_or(true) {
                    best = Some((sc, id_s, ak.to_string(), song.to_string(), singer.to_string()));
                }
            }
        }
    }

    if let Some((_, id_s, ak, song, singer)) = best {
        if let Some(lrc) = fetch_kugou_lrc_by_id(client, &id_s, &ak).await {
            return Some((lrc, song, singer));
        }
    }
    None
}

// ---------- Source: NetEase Cloud Synced LRC ----------

async fn fetch_netease_lrc_by_id(client: &reqwest::Client, song_id: i64) -> Option<String> {
    let res = client
        .get("https://music.163.com/api/song/lyric")
        .header("Referer", "https://music.163.com/")
        .header("User-Agent", "Mozilla/5.0")
        .query(&[
            ("os", "pc"),
            ("id", &song_id.to_string()),
            ("lv", "-1"),
            ("kv", "-1"),
            ("tv", "-1"),
        ])
        .send()
        .await
        .ok()?;
    let v: Value = res.json().await.ok()?;
    let lrc = v.pointer("/lrc/lyric").and_then(|x| x.as_str())?;
    if has_lrc_timestamps(lrc) {
        Some(lrc.to_string())
    } else {
        None
    }
}

async fn fetch_netease_synced(
    client: &reqwest::Client,
    clean_title: &str,
    primary_artist: &str,
    q_title: &HashSet<String>,
    q_artist: &HashSet<String>,
    ignore_artist: bool,
    duration: f64,
) -> Option<(String, String, String)> {
    let q = if !primary_artist.is_empty() && !ignore_artist {
        format!("{} {}", clean_title, primary_artist)
    } else {
        clean_title.to_string()
    };

    let res = client
        .get("https://music.163.com/api/search/get")
        .header("Referer", "https://music.163.com/")
        .header("User-Agent", "Mozilla/5.0")
        .query(&[("s", q.as_str()), ("type", "1"), ("limit", "8")])
        .send()
        .await
        .ok()?;
    let v: Value = res.json().await.ok()?;
    let songs = v.pointer("/result/songs").and_then(|x| x.as_array())?;

    let mut best: Option<(f64, i64, String, String)> = None;
    for s in songs {
        let id = match s.get("id").and_then(|x| x.as_i64()) {
            Some(x) => x,
            None => continue,
        };
        let name = s.get("name").and_then(|x| x.as_str()).unwrap_or("");
        let artist = s
            .get("artists")
            .and_then(|x| x.as_array())
            .map(|arr| {
                arr.iter()
                    .take(2)
                    .filter_map(|a| a.get("name").and_then(|n| n.as_str()))
                    .collect::<Vec<_>>()
                    .join(", ")
            })
            .unwrap_or_default();
        let dur_sec = s
            .get("duration")
            .and_then(|x| x.as_f64())
            .map(|ms| ms / 1000.0)
            .unwrap_or(0.0);

        if let Some(sc) = score_candidate_meta(
            name,
            &artist,
            dur_sec,
            true,
            q_title,
            q_artist,
            ignore_artist,
            duration,
        ) {
            if sc >= 85.0 && best.as_ref().map(|b| sc > b.0).unwrap_or(true) {
                best = Some((sc, id, name.to_string(), artist));
            }
        }
    }

    if let Some((_, id, name, artist)) = best {
        if let Some(lrc) = fetch_netease_lrc_by_id(client, id).await {
            return Some((lrc, name, artist));
        }
    }
    None
}

// ---------- Source: Lyrics.ovh Plain Fallback ----------

async fn fetch_lyrics_ovh(client: &reqwest::Client, artist: &str, title: &str) -> Option<String> {
    if artist.is_empty() || title.is_empty() {
        return None;
    }
    let url = format!(
        "https://api.lyrics.ovh/v1/{}/{}",
        url_encode_part(artist),
        url_encode_part(title)
    );
    let res = client.get(&url).send().await.ok()?;
    if !res.status().is_success() {
        return None;
    }
    let v: Value = res.json().await.ok()?;
    let txt = v.get("lyrics").and_then(|x| x.as_str())?.trim();
    if txt.len() > 30 {
        Some(txt.to_string())
    } else {
        None
    }
}

// ---------- Main Multi-Source Verified Waterfall ----------

#[tauri::command]
async fn fetch_lyrics(
    title: String,
    artist: String,
    album: String,
    duration: f64,
    video_id: Option<String>,
) -> Result<LyricsResult, String> {
    let client = fast_http_client();
    let safe_duration = if duration.is_finite() && duration > 0.0 {
        duration
    } else {
        0.0
    };
    let clean_title = clean_track_meta(&title);
    let primary_artist = primary_artist_name(&artist);
    let ignore_artist = is_label_or_generic_artist(&artist);
    let q_title_toks = lyric_tokens(&clean_title);
    let q_artist_toks = lyric_tokens(&artist);
    let clean_album = clean_track_meta(&album);

    // Run independent primary sources concurrently (cuts worst-case latency from ~40s to ~6-10s)
    let lrclib_exact_task = {
        let client = client.clone();
        let clean_title = clean_title.clone();
        let primary_artist = primary_artist.clone();
        let clean_album = clean_album.clone();
        tauri::async_runtime::spawn(async move {
            if clean_title.is_empty() || primary_artist.is_empty() || ignore_artist {
                return None;
            }
            let mut params: Vec<(&str, String)> = vec![
                ("track_name", clean_title),
                ("artist_name", primary_artist),
            ];
            if !clean_album.is_empty() {
                params.push(("album_name", clean_album));
            }
            if safe_duration > 15.0 {
                params.push(("duration", (safe_duration.round() as i64).to_string()));
            }
            let res = client
                .get("https://lrclib.net/api/get")
                .header("User-Agent", "Wav/1.1.3 (Desktop Music Player)")
                .query(&params)
                .send()
                .await
                .ok()?;
            if !res.status().is_success() {
                return None;
            }
            let v = res.json::<Value>().await.ok()?;
            let synced = v
                .get("syncedLyrics")
                .and_then(|s| s.as_str())
                .filter(|s| has_lrc_timestamps(s))
                .map(|s| s.to_string());
            let plain = v
                .get("plainLyrics")
                .and_then(|s| s.as_str())
                .filter(|s| !s.trim().is_empty())
                .map(|s| s.to_string());
            synced.map(|s| LyricsResult {
                synced_lyrics: Some(s),
                plain_lyrics: plain,
                track_name: v
                    .get("trackName")
                    .and_then(|x| x.as_str())
                    .map(|x| x.to_string()),
                artist_name: v
                    .get("artistName")
                    .and_then(|x| x.as_str())
                    .map(|x| x.to_string()),
                source: "LRCLIB Exact".to_string(),
            })
        })
    };

    let ytm_task = {
        let vid = video_id.clone();
        tauri::async_runtime::spawn(async move {
            if let Some(ref v) = vid {
                if !v.trim().is_empty() {
                    return fetch_ytm_lyrics(v).await;
                }
            }
            (None, None)
        })
    };

    let lrclib_search_task = {
        let client = client.clone();
        let clean_title = clean_title.clone();
        let primary_artist = primary_artist.clone();
        let clean_album = clean_album.clone();
        let q_title_toks = q_title_toks.clone();
        let q_artist_toks = q_artist_toks.clone();
        tauri::async_runtime::spawn(async move {
            let mut queries: Vec<String> = Vec::new();
            if !clean_title.is_empty() && !primary_artist.is_empty() && !ignore_artist {
                queries.push(format!("{} {}", clean_title, primary_artist));
            }
            if !clean_title.is_empty() {
                queries.push(clean_title.clone());
            }
            if !clean_title.is_empty()
                && !clean_album.is_empty()
                && clean_album.to_lowercase() != clean_title.to_lowercase()
            {
                queries.push(format!("{} {}", clean_title, clean_album));
            }

            let mut best_synced: Option<(f64, Value)> = None;
            let mut best_plain: Option<(f64, Value)> = None;

            for q in queries {
                if let Ok(res) = client
                    .get("https://lrclib.net/api/search")
                    .header("User-Agent", "Wav/1.1.3 (Desktop Music Player)")
                    .query(&[("q", q)])
                    .send()
                    .await
                {
                    if res.status().is_success() {
                        if let Ok(Value::Array(items)) = res.json::<Value>().await {
                            for item in items {
                                let has_synced = item
                                    .get("syncedLyrics")
                                    .and_then(|s| s.as_str())
                                    .map(has_lrc_timestamps)
                                    .unwrap_or(false);
                                let has_plain = item
                                    .get("plainLyrics")
                                    .and_then(|s| s.as_str())
                                    .map(|s| !s.trim().is_empty())
                                    .unwrap_or(false);
                                if !has_synced && !has_plain {
                                    continue;
                                }
                                let ct =
                                    item.get("trackName").and_then(|v| v.as_str()).unwrap_or("");
                                let ca = item
                                    .get("artistName")
                                    .and_then(|v| v.as_str())
                                    .unwrap_or("");
                                let cd =
                                    item.get("duration").and_then(|v| v.as_f64()).unwrap_or(0.0);

                                if let Some(sc) = score_candidate_meta(
                                    ct,
                                    ca,
                                    cd,
                                    has_synced,
                                    &q_title_toks,
                                    &q_artist_toks,
                                    ignore_artist,
                                    safe_duration,
                                ) {
                                    if has_synced {
                                        if best_synced
                                            .as_ref()
                                            .map(|b| sc > b.0)
                                            .unwrap_or(true)
                                        {
                                            best_synced = Some((sc, item));
                                        }
                                    } else if best_plain
                                        .as_ref()
                                        .map(|b| sc > b.0)
                                        .unwrap_or(true)
                                    {
                                        best_plain = Some((sc, item));
                                    }
                                }
                            }
                        }
                    }
                }
                if best_synced
                    .as_ref()
                    .map(|b| b.0 >= 130.0)
                    .unwrap_or(false)
                {
                    break;
                }
            }
            (best_synced, best_plain)
        })
    };

    let kugou_task = {
        let client = client.clone();
        let clean_title = clean_title.clone();
        let primary_artist = primary_artist.clone();
        let q_title_toks = q_title_toks.clone();
        let q_artist_toks = q_artist_toks.clone();
        tauri::async_runtime::spawn(async move {
            if clean_title.is_empty() {
                return None;
            }
            fetch_kugou_synced(
                &client,
                &clean_title,
                &primary_artist,
                &q_title_toks,
                &q_artist_toks,
                ignore_artist,
                safe_duration,
            )
            .await
        })
    };

    let netease_task = {
        let client = client.clone();
        let clean_title = clean_title.clone();
        let primary_artist = primary_artist.clone();
        let q_title_toks = q_title_toks.clone();
        let q_artist_toks = q_artist_toks.clone();
        tauri::async_runtime::spawn(async move {
            if clean_title.is_empty() {
                return None;
            }
            fetch_netease_synced(
                &client,
                &clean_title,
                &primary_artist,
                &q_title_toks,
                &q_artist_toks,
                ignore_artist,
                safe_duration,
            )
            .await
        })
    };

    // Preserve exact priority ordering while tasks execute concurrently
    if let Ok(Some(exact)) = lrclib_exact_task.await {
        ytm_task.abort();
        lrclib_search_task.abort();
        kugou_task.abort();
        netease_task.abort();
        return Ok(exact);
    }

    let (ytm_synced, ytm_plain_backup) = ytm_task.await.unwrap_or((None, None));
    if ytm_synced.is_some() {
        lrclib_search_task.abort();
        kugou_task.abort();
        netease_task.abort();
        return Ok(LyricsResult {
            synced_lyrics: ytm_synced,
            plain_lyrics: None,
            track_name: Some(title),
            artist_name: Some(artist),
            source: "YT Music Synced".to_string(),
        });
    }

    let (lrclib_best_synced, lrclib_best_plain) =
        lrclib_search_task.await.unwrap_or((None, None));
    if let Some((_, v)) = lrclib_best_synced {
        kugou_task.abort();
        netease_task.abort();
        return Ok(LyricsResult {
            synced_lyrics: v
                .get("syncedLyrics")
                .and_then(|s| s.as_str())
                .map(|s| s.to_string()),
            plain_lyrics: v
                .get("plainLyrics")
                .and_then(|s| s.as_str())
                .map(|s| s.to_string()),
            track_name: v
                .get("trackName")
                .and_then(|s| s.as_str())
                .map(|s| s.to_string()),
            artist_name: v
                .get("artistName")
                .and_then(|s| s.as_str())
                .map(|s| s.to_string()),
            source: "LRCLIB".to_string(),
        });
    }

    if let Ok(Some((lrc, song, singer))) = kugou_task.await {
        netease_task.abort();
        return Ok(LyricsResult {
            synced_lyrics: Some(lrc),
            plain_lyrics: None,
            track_name: Some(song),
            artist_name: Some(singer),
            source: "KuGou Synced".to_string(),
        });
    }

    if let Ok(Some((lrc, song, singer))) = netease_task.await {
        return Ok(LyricsResult {
            synced_lyrics: Some(lrc),
            plain_lyrics: None,
            track_name: Some(song),
            artist_name: Some(singer),
            source: "NetEase Synced".to_string(),
        });
    }

    // Plain fallbacks (Prefer YT Music Official exact-track lyrics first!)
    if let Some(ytm_text) = ytm_plain_backup {
        return Ok(LyricsResult {
            synced_lyrics: None,
            plain_lyrics: Some(ytm_text),
            track_name: Some(title),
            artist_name: Some(artist),
            source: "YT Music Official".to_string(),
        });
    }

    if let Some((_, v)) = lrclib_best_plain {
        return Ok(LyricsResult {
            synced_lyrics: None,
            plain_lyrics: v
                .get("plainLyrics")
                .and_then(|s| s.as_str())
                .map(|s| s.to_string()),
            track_name: v
                .get("trackName")
                .and_then(|s| s.as_str())
                .map(|s| s.to_string()),
            artist_name: v
                .get("artistName")
                .and_then(|s| s.as_str())
                .map(|s| s.to_string()),
            source: "LRCLIB Plain".to_string(),
        });
    }

    if !clean_title.is_empty() && !primary_artist.is_empty() && !ignore_artist {
        if let Some(ovh) = fetch_lyrics_ovh(&client, &primary_artist, &clean_title).await {
            return Ok(LyricsResult {
                synced_lyrics: None,
                plain_lyrics: Some(ovh),
                track_name: Some(title),
                artist_name: Some(artist),
                source: "Lyrics.ovh".to_string(),
            });
        }
    }

    Ok(LyricsResult {
        synced_lyrics: None,
        plain_lyrics: None,
        track_name: None,
        artist_name: None,
        source: "None".to_string(),
    })
}

// ---------- Multi-Source Manual Fix Picker (LRCLIB + KuGou + NetEase) ----------

#[tauri::command]
async fn search_lyrics_candidates(query: String) -> Result<Vec<LyricCandidate>, String> {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return Ok(vec![]);
    }
    let client = fast_http_client();
    let mut out: Vec<LyricCandidate> = Vec::new();

    // 1. LRCLIB
    if let Ok(res) = client
        .get("https://lrclib.net/api/search")
        .header("User-Agent", "Wav/0.6.0 (Desktop Music Player)")
        .query(&[("q", trimmed)])
        .send()
        .await
    {
        if let Ok(Value::Array(items)) = res.json::<Value>().await {
            for v in items.into_iter().take(10) {
                let synced = v
                    .get("syncedLyrics")
                    .and_then(|s| s.as_str())
                    .filter(|s| has_lrc_timestamps(s))
                    .map(|s| s.to_string());
                let plain = v
                    .get("plainLyrics")
                    .and_then(|s| s.as_str())
                    .filter(|s| !s.trim().is_empty())
                    .map(|s| s.to_string());
                if synced.is_none() && plain.is_none() {
                    continue;
                }
                out.push(LyricCandidate {
                    id: format!("lrc-{}", v.get("id").and_then(|x| x.as_i64()).unwrap_or(0)),
                    track_name: v.get("trackName").and_then(|x| x.as_str()).unwrap_or("Unknown").to_string(),
                    artist_name: v.get("artistName").and_then(|x| x.as_str()).unwrap_or("Unknown").to_string(),
                    album_name: v.get("albumName").and_then(|x| x.as_str()).unwrap_or("").to_string(),
                    duration: v.get("duration").and_then(|x| x.as_f64()).unwrap_or(0.0),
                    source: "LRCLIB".to_string(),
                    synced_lyrics: synced,
                    plain_lyrics: plain,
                });
            }
        }
    }

    // 2. KuGou (Top 3 synced hits)
    if let Ok(res) = client
        .get("https://lyrics.kugou.com/search")
        .header("User-Agent", "Mozilla/5.0")
        .query(&[("ver", "1"), ("man", "yes"), ("client", "pc"), ("keyword", trimmed)])
        .send()
        .await
    {
        if let Ok(v) = res.json::<Value>().await {
            if let Some(cands) = v.get("candidates").and_then(|x| x.as_array()) {
                for c in cands.iter().take(3) {
                    let song = c.get("song").and_then(|x| x.as_str()).unwrap_or("Unknown");
                    let singer = c.get("singer").and_then(|x| x.as_str()).unwrap_or("Unknown");
                    let dur_sec = c.get("duration").and_then(|x| x.as_f64()).map(|ms| ms / 1000.0).unwrap_or(0.0);
                    let id = c.get("id").and_then(|x| x.as_str().map(|s| s.to_string()).or_else(|| x.as_i64().map(|n| n.to_string())));
                    let ak = c.get("accesskey").and_then(|x| x.as_str());
                    if let (Some(id_s), Some(ak_s)) = (id, ak) {
                        if let Some(lrc) = fetch_kugou_lrc_by_id(&client, &id_s, ak_s).await {
                            out.push(LyricCandidate {
                                id: format!("kg-{}", id_s),
                                track_name: song.to_string(),
                                artist_name: singer.to_string(),
                                album_name: String::new(),
                                duration: dur_sec,
                                source: "KuGou".to_string(),
                                synced_lyrics: Some(lrc),
                                plain_lyrics: None,
                            });
                        }
                    }
                }
            }
        }
    }

    // 3. NetEase (Top 3 synced hits)
    if let Ok(res) = client
        .get("https://music.163.com/api/search/get")
        .header("Referer", "https://music.163.com/")
        .header("User-Agent", "Mozilla/5.0")
        .query(&[("s", trimmed), ("type", "1"), ("limit", "4")])
        .send()
        .await
    {
        if let Ok(v) = res.json::<Value>().await {
            if let Some(songs) = v.pointer("/result/songs").and_then(|x| x.as_array()) {
                let mut added = 0;
                for s in songs {
                    if added >= 3 {
                        break;
                    }
                    let id = match s.get("id").and_then(|x| x.as_i64()) {
                        Some(x) => x,
                        None => continue,
                    };
                    let name = s.get("name").and_then(|x| x.as_str()).unwrap_or("Unknown");
                    let artist = s
                        .get("artists")
                        .and_then(|x| x.as_array())
                        .map(|arr| {
                            arr.iter()
                                .take(2)
                                .filter_map(|a| a.get("name").and_then(|n| n.as_str()))
                                .collect::<Vec<_>>()
                                .join(", ")
                        })
                        .unwrap_or_default();
                    let dur_sec = s.get("duration").and_then(|x| x.as_f64()).map(|ms| ms / 1000.0).unwrap_or(0.0);
                    if let Some(lrc) = fetch_netease_lrc_by_id(&client, id).await {
                        out.push(LyricCandidate {
                            id: format!("ne-{}", id),
                            track_name: name.to_string(),
                            artist_name: artist,
                            album_name: String::new(),
                            duration: dur_sec,
                            source: "NetEase".to_string(),
                            synced_lyrics: Some(lrc),
                            plain_lyrics: None,
                        });
                        added += 1;
                    }
                }
            }
        }
    }

    out.sort_by_key(|c| if c.synced_lyrics.is_some() { 0 } else { 1 });
    out.truncate(18);
    Ok(out)
}

fn is_blocked_image_host(host: &str) -> bool {
    let low = host.trim().trim_matches(|c| c == '[' || c == ']').to_lowercase();
    if low == "localhost" || low.ends_with(".localhost") || low == "0.0.0.0" {
        return true;
    }
    if let Ok(ip) = low.parse::<std::net::IpAddr>() {
        return match ip {
            std::net::IpAddr::V4(v4) => {
                v4.is_loopback() || v4.is_private() || v4.is_link_local() || v4.is_unspecified()
            }
            std::net::IpAddr::V6(v6) => v6.is_loopback() || v6.is_unspecified(),
        };
    }
    false
}

#[tauri::command]
async fn fetch_image_data_url(url: String) -> Result<String, String> {
    let parsed = tauri::Url::parse(url.trim()).map_err(|_| "Invalid image URL".to_string())?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err("Unsupported image URL scheme".to_string());
    }
    let host = parsed.host_str().unwrap_or("");
    if host.is_empty() || is_blocked_image_host(host) {
        return Err("Blocked image host".to_string());
    }
    let client = shared_http_client();
    let res = client
        .get(parsed)
        .header("User-Agent", "Mozilla/5.0")
        .send()
        .await
        .map_err(|e| format!("Image fetch failed: {}", e))?;

    if !res.status().is_success() {
        return Err(format!("Image HTTP {}", res.status()));
    }

    let raw_ct = res
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .trim()
        .to_string();
    let ct_mime = raw_ct
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_lowercase();
    let content_type = if ct_mime.starts_with("image/") {
        ct_mime
    } else if ct_mime.is_empty() {
        "image/jpeg".to_string()
    } else {
        return Err(format!("Non-image response ({})", ct_mime));
    };

    if res.content_length().unwrap_or(0) > 6_000_000 {
        return Err("Image too large".to_string());
    }
    let bytes = res
        .bytes()
        .await
        .map_err(|e| format!("Image read failed: {}", e))?;
    if bytes.is_empty() {
        return Err("Empty image response".to_string());
    }
    if bytes.len() > 6_000_000 {
        return Err("Image too large".to_string());
    }

    let b64 = general_purpose::STANDARD.encode(&bytes);
    Ok(format!("data:{};base64,{}", content_type, b64))
}

#[tauri::command]
async fn save_poster_png(filename: String, data_url: String) -> Result<String, String> {
    let b64 = data_url
        .split_once(',')
        .map(|(_, data)| data)
        .unwrap_or(&data_url);

    let bytes = general_purpose::STANDARD
        .decode(b64)
        .map_err(|e| format!("Base64 decode failed: {}", e))?;
    if bytes.len() > 25_000_000 {
        return Err("Poster image too large.".to_string());
    }

    let home = std::env::var("HOME").or_else(|_| std::env::var("USERPROFILE")).map_err(|_| "Could not find home directory".to_string())?;
    let mut dir = PathBuf::from(&home).join("Downloads").join("Wav-Posters");
    if fs::create_dir_all(&dir).is_err() {
        dir = PathBuf::from(&home).join("Desktop");
    }

    let raw_name: String = filename
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let cleaned = raw_name.replace("..", "_");
    let cleaned = cleaned.trim_start_matches('.');
    let safe_name = if cleaned.is_empty() {
        "wav-poster.png".to_string()
    } else if cleaned.to_lowercase().ends_with(".png") {
        cleaned.to_string()
    } else {
        format!("{}.png", cleaned)
    };

    let file_path = dir.join(safe_name);
    fs::write(&file_path, bytes).map_err(|e| format!("File write failed: {}", e))?;

    Ok(file_path.to_string_lossy().to_string())
}
struct YtEngineState(Mutex<bool>);
struct YtEnginePort(u16);

const MAX_YT_CONNS: usize = 16;
const MAX_YT_HEADER_BYTES: usize = 16_384;
const MAX_YT_BODY_BYTES: usize = 65_536;

static ACTIVE_YT_CONNS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
static YT_ENGINE_TOKEN: std::sync::OnceLock<String> = std::sync::OnceLock::new();

struct YtConnGuard;
impl Drop for YtConnGuard {
    fn drop(&mut self) {
        ACTIVE_YT_CONNS.fetch_sub(1, std::sync::atomic::Ordering::Relaxed);
    }
}

fn yt_engine_token() -> &'static str {
    YT_ENGINE_TOKEN
        .get_or_init(|| {
            use std::collections::hash_map::RandomState;
            use std::hash::{BuildHasher, Hasher};
            let now = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0);
            let mut h1 = RandomState::new().build_hasher();
            h1.write_u128(now);
            h1.write_u32(std::process::id());
            let mut h2 = RandomState::new().build_hasher();
            h2.write_u64(h1.finish());
            h2.write_u128(now.rotate_left(23));
            format!("{:016x}{:016x}", h1.finish(), h2.finish())
        })
        .as_str()
}

fn constant_time_eq_bytes(a: &str, b: &str) -> bool {
    let ab = a.as_bytes();
    let bb = b.as_bytes();
    if ab.len() != bb.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in ab.iter().zip(bb.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn yt_query_param<'a>(target: &'a str, key: &str) -> Option<&'a str> {
    let (_, query) = target.split_once('?')?;
    for pair in query.split('&') {
        if let Some((k, v)) = pair.split_once('=') {
            if k == key {
                return Some(v);
            }
        }
    }
    None
}

#[cfg(target_os = "macos")]
const YT_IFRAME_MEDIA_SESSION_SCRIPT: &str = r##"
(function () {
  if (window === window.top) return;
  if (!("mediaSession" in navigator) || typeof MediaSession === "undefined") return;
  var ms = navigator.mediaSession;
  var proto = MediaSession.prototype;
  var metaDesc = Object.getOwnPropertyDescriptor(proto, "metadata");
  var origSetMeta = metaDesc && metaDesc.set;
  var origSetHandler = proto.setActionHandler;
  var origSetPos = proto.setPositionState;

  try {
    if (metaDesc && metaDesc.configurable) {
      Object.defineProperty(proto, "metadata", {
        configurable: true,
        enumerable: true,
        get: metaDesc.get,
        set: function () {}
      });
    }
    proto.setActionHandler = function () {};
    proto.setPositionState = function () {};
  } catch (_) {}

  function bindWavHandlers() {
    if (!origSetHandler) return;
    var postCtrl = function (action) {
      try { window.parent.postMessage({ __wavMediaCtrl: action }, "*"); } catch (_) {}
    };
    try { origSetHandler.call(ms, "play", function () { postCtrl("play"); }); } catch (_) {}
    try { origSetHandler.call(ms, "pause", function () { postCtrl("pause"); }); } catch (_) {}
    try { origSetHandler.call(ms, "nexttrack", function () { postCtrl("next"); }); } catch (_) {}
    try { origSetHandler.call(ms, "previoustrack", function () { postCtrl("prev"); }); } catch (_) {}
    try {
      origSetHandler.call(ms, "seekto", function (d) {
        if (d && typeof d.seekTime === "number" && isFinite(d.seekTime)) {
          try { window.parent.postMessage({ __wavMediaSeek: d.seekTime }, "*"); } catch (_) {}
        }
      });
    } catch (_) {}
    try { origSetHandler.call(ms, "seekforward", null); } catch (_) {}
    try { origSetHandler.call(ms, "seekbackward", null); } catch (_) {}
  }

  bindWavHandlers();

  window.addEventListener("message", function (ev) {
    var d = ev && ev.data;
    if (!d || !d.__wavMeta) return;
    var m = d.__wavMeta;
    bindWavHandlers();
    if (origSetMeta && typeof MediaMetadata !== "undefined") {
      try {
        origSetMeta.call(
          ms,
          m.title
            ? new MediaMetadata({
                title: String(m.title || ""),
                artist: String(m.artist || ""),
                album: String(m.album || ""),
                artwork: m.coverUrl ? [{ src: String(m.coverUrl) }] : []
              })
            : null
        );
      } catch (_) {}
    }
    try {
      ms.playbackState = !m.title ? "none" : m.isPlaying ? "playing" : "paused";
    } catch (_) {}
    if (origSetPos && m.duration > 1 && isFinite(m.duration)) {
      try {
        var pos = Math.max(0, Math.min(m.duration, Number(m.position) || 0));
        origSetPos.call(ms, {
          duration: m.duration,
          playbackRate: 1,
          position: pos
        });
      } catch (_) {}
    }
  });
})();
"##;

const YT_ENGINE_HTML_TEMPLATE: &str = r##"<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="referrer" content="strict-origin-when-cross-origin" />
  <style>
    html,body{margin:0;padding:0;width:200px;height:200px;overflow:hidden;background:#000;position:relative;}
    #player0,#player1{position:absolute;top:0;left:0;width:200px;height:200px;overflow:hidden;}
  </style>
</head>
<body>
  <div id="player0"></div>
  <div id="player1"></div>
  <script>
    var players = [null, null];
    var readyFlags = [false, false];
    var creatingFlags = [false, false];
    var pendingAction = [null, null];
    var apiReady = false;
    var activeIdx = 0;
    var fadingOutIdx = -1;
    var masterVol = 85;
    var progTimer = null;
    var fadeTimer = null;
    var fadeState = null;
    var preloadState = { idx: -1, videoId: null, armed: false };
    var lastCt = -1;
    var lastSt = -1;
    var lastMeta = null;
    var ytDeckActive = false;

    function broadcastMeta(m) {
      if (!m) return;
      try {
        var frames = document.querySelectorAll("iframe");
        for (var i = 0; i < frames.length; i++) {
          if (frames[i] && frames[i].contentWindow) {
            frames[i].contentWindow.postMessage({ __wavMeta: m }, "*");
          }
        }
      } catch (_) {}
    }

    window.addEventListener("message", function (ev) {
      var d = ev && ev.data;
      if (!d || typeof d !== "object") return;
      if (typeof d.__wavMediaCtrl === "string") {
        sendEvent({ type: "media_control", action: d.__wavMediaCtrl });
      } else if (typeof d.__wavMediaSeek === "number" && isFinite(d.__wavMediaSeek)) {
        sendEvent({ type: "media_seek", time: d.__wavMediaSeek });
      }
    });

    function sendEvent(msg) {
      try {
        fetch("/event?t=__WAV_YT_TOKEN__", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(msg)
        }).catch(function () {});
      } catch (e) {}
    }

    function stopDeckHard(idx) {
      if (idx < 0 || idx > 1) return;
      pendingAction[idx] = null;
      if (preloadState.idx === idx) {
        preloadState = { idx: -1, videoId: null, armed: false };
      }
      if (readyFlags[idx] && players[idx]) {
        try { players[idx].setVolume(0); } catch (_) {}
        try { players[idx].pauseVideo(); } catch (_) {}
        try { players[idx].stopVideo(); } catch (_) {}
      }
    }

    function stopFade(stopOutgoing) {
      if (fadeTimer) {
        clearInterval(fadeTimer);
        fadeTimer = null;
      }
      var oldOut = fadeState ? fadeState.outIdx : fadingOutIdx;
      fadeState = null;
      fadingOutIdx = -1;
      if (stopOutgoing && oldOut >= 0 && oldOut !== activeIdx) {
        stopDeckHard(oldOut);
      }
    }

    function startFade(outIdx, inIdx, durMs) {
      stopFade(false);
      fadingOutIdx = outIdx;
      fadeState = {
        outIdx: outIdx,
        inIdx: inIdx,
        startMs: Date.now(),
        durMs: Math.max(800, Number(durMs) || 4000)
      };
      fadeTimer = setInterval(function () {
        if (!fadeState) return;
        var elapsed = Date.now() - fadeState.startMs;
        var p = Math.min(1, elapsed / fadeState.durMs);
        var outGain = Math.cos(p * Math.PI * 0.5);
        var inGain = Math.sin(p * Math.PI * 0.5);

        if (fadeState.outIdx >= 0 && readyFlags[fadeState.outIdx] && players[fadeState.outIdx]) {
          try { players[fadeState.outIdx].setVolume(Math.round(masterVol * outGain)); } catch (_) {}
        }
        if (fadeState.inIdx >= 0 && readyFlags[fadeState.inIdx] && players[fadeState.inIdx]) {
          try { players[fadeState.inIdx].setVolume(Math.round(masterVol * inGain)); } catch (_) {}
        }

        if (p >= 1) {
          var finIn = fadeState.inIdx;
          var finOut = fadeState.outIdx;
          clearInterval(fadeTimer);
          fadeTimer = null;
          fadeState = null;
          fadingOutIdx = -1;
          if (finIn >= 0 && readyFlags[finIn] && players[finIn]) {
            try { players[finIn].setVolume(masterVol); } catch (_) {}
          }
          if (finOut >= 0) {
            stopDeckHard(finOut);
          }
        }
      }, 50);
    }

    function startPolling() {
      if (progTimer) clearInterval(progTimer);
      progTimer = setInterval(function () {
        var idx = activeIdx;
        if (idx === fadingOutIdx) return;
        if (!readyFlags[idx] || !players[idx] || !players[idx].getCurrentTime) return;
        try {
          var st = players[idx].getPlayerState ? players[idx].getPlayerState() : -1;
          if (st !== 1 && st !== 2 && st !== 3) return;
          var ct = players[idx].getCurrentTime() || 0;
          var dur = players[idx].getDuration() || 0;
          if (st !== 1 && Math.abs(ct - lastCt) < 0.08 && st === lastSt) return;
          if (Math.abs(ct - lastCt) < 0.06 && st === lastSt) return;
          lastCt = ct;
          lastSt = st;
          sendEvent({ type: "progress", currentTime: ct, duration: dur });
        } catch (e) {}
      }, 450);
    }

    function createDeck(idx) {
      if (!apiReady || players[idx] || creatingFlags[idx]) return;
      creatingFlags[idx] = true;
      players[idx] = new YT.Player("player" + idx, {
        height: "200",
        width: "200",
        playerVars: {
          autoplay: 1,
          controls: 0,
          modestbranding: 1,
          playsinline: 1,
          rel: 0,
          enablejsapi: 1,
          iv_load_policy: 3,
          cc_load_policy: 0,
          fs: 0,
          disablekb: 1,
          origin: window.location.origin
        },
        events: {
          onReady: function (e) {
            readyFlags[idx] = true;
            creatingFlags[idx] = false;
            if (idx === 0) {
              startPolling();
              sendEvent({ type: "ready" });
            }
            var act = pendingAction[idx];
            pendingAction[idx] = null;
            if (act && act.videoId) {
              if (act.mode === "preload") {
                try { e.target.mute(); e.target.setVolume(0); } catch (_) {}
                preloadState = { idx: idx, videoId: act.videoId, armed: true };
                e.target.loadVideoById({ videoId: act.videoId, suggestedQuality: "small" });
              } else if (act.mode === "fadein") {
                try { e.target.unMute(); e.target.setVolume(0); } catch (_) {}
                e.target.loadVideoById({ videoId: act.videoId, suggestedQuality: "small" });
              } else {
                try { e.target.unMute(); e.target.setVolume(masterVol); } catch (_) {}
                e.target.loadVideoById({ videoId: act.videoId, suggestedQuality: "small" });
              }
            } else {
              try { e.target.setVolume(idx === activeIdx ? masterVol : 0); } catch (_) {}
            }
          },
          onStateChange: function (e) {
            if (e.data === 1 || e.data === 3) {
              try { e.target.setPlaybackQuality && e.target.setPlaybackQuality("small"); } catch (_) {}
            }
            if (preloadState.idx === idx && idx !== activeIdx) {
              if (preloadState.armed && e.data === 1) {
                preloadState.armed = false;
                try {
                  e.target.pauseVideo();
                  e.target.seekTo(0, true);
                } catch (_) {}
              }
              return;
            }
            if (idx !== activeIdx || idx === fadingOutIdx) return;
            if ((e.data === 1 || e.data === 2) && ytDeckActive && lastMeta) {
              broadcastMeta(lastMeta);
            }
            sendEvent({ type: "state", state: e.data });
          },
          onError: function (e) {
            if (preloadState.idx === idx && idx !== activeIdx) {
              preloadState = { idx: -1, videoId: null, armed: false };
              return;
            }
            if (idx !== activeIdx || idx === fadingOutIdx) return;
            sendEvent({ type: "error", code: e.data });
          }
        }
      });
    }

    window.__dhwaveCmd = function (d) {
      if (!d || !d.cmd) return;

      if (d.cmd === "load" && d.videoId) {
        ytDeckActive = true;
        stopFade(true);
        var other = 1 - activeIdx;
        stopDeckHard(other);
        preloadState = { idx: -1, videoId: null, armed: false };
        lastCt = -1;
        lastSt = -1;
        if (readyFlags[activeIdx] && players[activeIdx] && players[activeIdx].loadVideoById) {
          try { players[activeIdx].unMute(); players[activeIdx].setVolume(masterVol); } catch (_) {}
          players[activeIdx].loadVideoById({ videoId: d.videoId, suggestedQuality: "small" });
        } else {
          pendingAction[activeIdx] = { mode: "load", videoId: d.videoId };
          createDeck(activeIdx);
        }
      } else if (d.cmd === "preload" && d.videoId) {
        var standby = 1 - activeIdx;
        if (fadeState && (fadeState.outIdx === standby || fadeState.inIdx === standby)) return;
        if (preloadState.idx === standby && preloadState.videoId === d.videoId) return;
        if (readyFlags[standby] && players[standby]) {
          try { players[standby].mute(); players[standby].setVolume(0); } catch (_) {}
          preloadState = { idx: standby, videoId: d.videoId, armed: true };
          players[standby].loadVideoById({ videoId: d.videoId, suggestedQuality: "small" });
        } else {
          pendingAction[standby] = { mode: "preload", videoId: d.videoId };
          createDeck(standby);
        }
      } else if (d.cmd === "crossfade" && d.videoId) {
        ytDeckActive = true;
        var oldIdx = activeIdx;
        var newIdx = 1 - activeIdx;
        activeIdx = newIdx;
        lastCt = -1;
        lastSt = -1;

        var isHot = preloadState.idx === newIdx && preloadState.videoId === d.videoId;
        preloadState = { idx: -1, videoId: null, armed: false };

        if (readyFlags[newIdx] && players[newIdx]) {
          try { players[newIdx].setVolume(0); players[newIdx].unMute(); } catch (_) {}
          if (isHot) {
            try { players[newIdx].playVideo(); } catch (_) {}
          } else {
            players[newIdx].loadVideoById({ videoId: d.videoId, suggestedQuality: "small" });
          }
        } else {
          pendingAction[newIdx] = { mode: "fadein", videoId: d.videoId };
          createDeck(newIdx);
        }
        startFade(oldIdx, newIdx, (Number(d.duration) || 4) * 1000);
      } else if (d.cmd === "fadeout") {
        var curOut = activeIdx;
        stopDeckHard(1 - curOut);
        if (readyFlags[curOut] && players[curOut]) {
          startFade(curOut, -1, (Number(d.duration) || 4) * 1000);
        }
      } else if (d.cmd === "fadein" && d.videoId) {
        ytDeckActive = true;
        stopFade(true);
        var inIdx = (preloadState.idx >= 0 && preloadState.videoId === d.videoId)
          ? preloadState.idx
          : activeIdx;
        var otherIdx = 1 - inIdx;
        stopDeckHard(otherIdx);
        activeIdx = inIdx;
        lastCt = -1;
        lastSt = -1;

        var hotIn = preloadState.idx === inIdx && preloadState.videoId === d.videoId;
        preloadState = { idx: -1, videoId: null, armed: false };

        if (readyFlags[inIdx] && players[inIdx]) {
          try { players[inIdx].setVolume(0); players[inIdx].unMute(); } catch (_) {}
          if (hotIn) {
            try { players[inIdx].playVideo(); } catch (_) {}
          } else {
            players[inIdx].loadVideoById({ videoId: d.videoId, suggestedQuality: "small" });
          }
        } else {
          pendingAction[inIdx] = { mode: "fadein", videoId: d.videoId };
          createDeck(inIdx);
        }
        startFade(-1, inIdx, (Number(d.duration) || 4) * 1000);
      } else if (d.cmd === "play") {
        if (readyFlags[activeIdx] && players[activeIdx]) {
          if (!fadeState) {
            try { players[activeIdx].unMute(); players[activeIdx].setVolume(masterVol); } catch (_) {}
          }
          players[activeIdx].playVideo();
        }
      } else if (d.cmd === "pause") {
        stopFade(true);
        pendingAction[0] = null;
        pendingAction[1] = null;
        for (var k = 0; k < 2; k++) {
          if (readyFlags[k] && players[k] && players[k].pauseVideo) {
            try { players[k].pauseVideo(); } catch (_) {}
          }
        }
      } else if (d.cmd === "seek") {
        if (readyFlags[activeIdx] && players[activeIdx]) {
          players[activeIdx].seekTo(Number(d.time) || 0, true);
        }
      } else if (d.cmd === "stop") {
        ytDeckActive = false;
        stopFade(true);
        stopDeckHard(0);
        stopDeckHard(1);
        lastMeta = null;
        broadcastMeta({ title: "", artist: "", album: "", coverUrl: "", duration: 0, position: 0, isPlaying: false });
      } else if (d.cmd === "meta") {
        lastMeta = {
          title: d.title || "",
          artist: d.artist || "",
          album: d.album || "",
          coverUrl: d.coverUrl || "",
          duration: Number(d.duration) || 0,
          position: Number(d.position) || 0,
          isPlaying: Boolean(d.isPlaying)
        };
        if (ytDeckActive) {
          broadcastMeta(lastMeta);
        }
      } else if (d.cmd === "volume") {
        masterVol = Math.max(0, Math.min(100, Number(d.volume) || 0));
        if (!fadeState && readyFlags[activeIdx] && players[activeIdx] && players[activeIdx].setVolume) {
          players[activeIdx].setVolume(masterVol);
        }
      }
    };

    window.onYouTubeIframeAPIReady = function () {
      apiReady = true;
      createDeck(0);
    };

    var tag = document.createElement("script");
    tag.src = "https://www.youtube.com/iframe_api";
    tag.onerror = function () {
      sendEvent({ type: "api_error" });
    };
    document.head.appendChild(tag);
  </script>
</body>
</html>"##;

fn start_yt_engine_server(app: AppHandle) -> u16 {
    let token = yt_engine_token().to_string();
    let html_body = YT_ENGINE_HTML_TEMPLATE.replace("__WAV_YT_TOKEN__", &token);

    let listener = match std::net::TcpListener::bind("127.0.0.1:0") {
        Ok(l) => l,
        Err(e) => {
            eprintln!("[Wav] YT engine server bind failed: {}", e);
            return 0;
        }
    };
    let port = listener.local_addr().map(|a| a.port()).unwrap_or(0);

    std::thread::spawn(move || {
        use std::io::{Read, Write};
        use std::sync::atomic::Ordering;
        for stream in listener.incoming().flatten() {
            if ACTIVE_YT_CONNS.fetch_add(1, Ordering::Relaxed) >= MAX_YT_CONNS {
                ACTIVE_YT_CONNS.fetch_sub(1, Ordering::Relaxed);
                drop(stream);
                continue;
            }
            let app_clone = app.clone();
            let html_clone = html_body.clone();
            let token_clone = token.clone();
            std::thread::spawn(move || {
                let _guard = YtConnGuard;
                let mut stream = stream;
                let _ = stream.set_read_timeout(Some(std::time::Duration::from_secs(15)));
                let _ = stream.set_write_timeout(Some(std::time::Duration::from_secs(5)));
                let _ = stream.set_nodelay(true);
                let mut raw = Vec::with_capacity(4096);
                let mut buf = [0u8; 4096];

                loop {
                    let mut header_end: Option<usize>;
                    let mut content_len: usize;
                    let mut wants_close: bool;
                    let mut is_http10 = false;
                    let mut saw_keep_alive: bool;

                    loop {
                        if let Some(pos) = raw.windows(4).position(|w| w == b"\r\n\r\n") {
                            let he = match pos.checked_add(4) {
                                Some(x) => x,
                                None => return,
                            };
                            header_end = Some(he);
                            let hdr = String::from_utf8_lossy(&raw[..pos]);
                            let first_line = hdr.lines().next().unwrap_or("");
                            if first_line.ends_with("HTTP/1.0") {
                                is_http10 = true;
                            }
                            content_len = 0;
                            wants_close = false;
                            saw_keep_alive = false;
                            for line in hdr.lines().skip(1) {
                                if let Some((k, v)) = line.split_once(':') {
                                    let kt = k.trim();
                                    let vt = v.trim();
                                    if kt.eq_ignore_ascii_case("content-length") {
                                        content_len = match vt.parse::<usize>() {
                                            Ok(n) if n <= MAX_YT_BODY_BYTES => n,
                                            _ => {
                                                let _ = stream.write_all(b"HTTP/1.1 413 Payload Too Large\r\nConnection: close\r\n\r\n");
                                                return;
                                            }
                                        };
                                    } else if kt.eq_ignore_ascii_case("connection") {
                                        if vt.eq_ignore_ascii_case("close") {
                                            wants_close = true;
                                        } else if vt.eq_ignore_ascii_case("keep-alive") {
                                            saw_keep_alive = true;
                                        }
                                    }
                                }
                            }
                            let total_needed = match he.checked_add(content_len) {
                                Some(n) => n,
                                None => return,
                            };
                            if raw.len() >= total_needed {
                                break;
                            }
                        } else if raw.len() > MAX_YT_HEADER_BYTES {
                            let _ = stream.write_all(
                                b"HTTP/1.1 431 Request Header Fields Too Large\r\nConnection: close\r\n\r\n",
                            );
                            return;
                        }

                        if raw.len() > MAX_YT_HEADER_BYTES + MAX_YT_BODY_BYTES {
                            return;
                        }

                        match stream.read(&mut buf) {
                            Ok(0) => return,
                            Ok(n) => raw.extend_from_slice(&buf[..n]),
                            Err(_) => return,
                        }
                    }

                    let he = match header_end {
                        Some(x) => x,
                        None => return,
                    };
                    let total_needed = match he.checked_add(content_len) {
                        Some(n) if n <= raw.len() => n,
                        _ => return,
                    };
                    let req_head = String::from_utf8_lossy(&raw[..he]).into_owned();
                    let body = raw[he..total_needed].to_vec();
                    raw.drain(..total_needed);

                    let first_line = req_head.lines().next().unwrap_or("");
                    let mut req_parts = first_line.split_whitespace();
                    let method = req_parts.next().unwrap_or("");
                    let target = req_parts.next().unwrap_or("/");
                    let path_only = target.split_once('?').map(|(p, _)| p).unwrap_or(target);
                    let close_after = wants_close || (is_http10 && !saw_keep_alive);

                    if method == "POST" && path_only == "/event" {
                        let tok = yt_query_param(target, "t").unwrap_or("");
                        if !constant_time_eq_bytes(tok, &token_clone) {
                            let _ = stream.write_all(
                                b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                            );
                            return;
                        }
                        if let Ok(val) = serde_json::from_slice::<Value>(&body) {
                            if val.get("type").and_then(|t| t.as_str()) == Some("ready") {
                                if let Some(st) = app_clone.try_state::<YtEngineState>() {
                                    if let Ok(mut g) = st.0.lock() {
                                        *g = true;
                                    }
                                }
                            } else if val.get("type").and_then(|t| t.as_str()) == Some("api_error") {
                                if let Some(st) = app_clone.try_state::<YtEngineState>() {
                                    if let Ok(mut g) = st.0.lock() {
                                        *g = false;
                                    }
                                }
                            }
                            let _ = app_clone.emit("dhwave-yt-event", val);
                        }
                        let resp = if close_after {
                            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}"
                        } else {
                            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 2\r\nConnection: keep-alive\r\nKeep-Alive: timeout=15\r\n\r\n{}"
                        };
                        if stream.write_all(resp.as_bytes()).is_err() || stream.flush().is_err() {
                            return;
                        }
                        if close_after {
                            return;
                        }
                    } else if method == "GET" && path_only == "/" {
                        let resp = format!(
                            "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n{}",
                            html_clone.len(),
                            html_clone
                        );
                        let _ = stream.write_all(resp.as_bytes());
                        let _ = stream.flush();
                        return;
                    } else {
                        let _ = stream.write_all(
                            b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                        );
                        return;
                    }
                }
            });
        }
    });

    port
}

#[tauri::command]
fn is_yt_engine_ready(st: State<YtEngineState>) -> bool {
    st.0.lock().map(|g| *g).unwrap_or(false)
}

#[tauri::command]
fn reload_yt_engine(app: AppHandle, st: State<YtEngineState>, port_st: State<YtEnginePort>) {
    if let Ok(mut g) = st.0.lock() {
        *g = false;
    }
    if port_st.0 > 0 {
        if let Some(win) = app.get_webview_window("yt-engine") {
            let _ = win.eval("window.location.reload();");
        }
    }
}

#[tauri::command]
fn yt_command(
    app: AppHandle,
    cmd: String,
    video_id: Option<String>,
    time: Option<f64>,
    volume: Option<f64>,
    duration: Option<f64>,
) {
    if let Some(win) = app.get_webview_window("yt-engine") {
        let payload = json!({
            "cmd": cmd,
            "videoId": video_id,
            "time": time,
            "volume": volume,
            "duration": duration,
        });
        let js = format!("window.__dhwaveCmd && window.__dhwaveCmd({});", payload);
        let _ = win.eval(&js);
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let media_port = library_offline::start_media_server();
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(library_offline::MediaServerPort(media_port))
        .manage(YtEngineState(Mutex::new(false)))
        .manage(native_features::create_discord_rpc_state())
        .setup(|app| {
            let _ = native_features::init_system_tray(app);
            native_features::init_media_controls(app);
            let port = start_yt_engine_server(app.handle().clone());
            app.manage(YtEnginePort(port));
            if port > 0 {
                if let Ok(url) = tauri::Url::parse(&format!("http://localhost:{}/", port)) {
                    let builder = WebviewWindowBuilder::new(
                        app,
                        "yt-engine",
                        WebviewUrl::External(url),
                    )
                    .title("Wav Audio Engine")
                    .inner_size(200.0, 200.0)
                    .visible(false)
                    .skip_taskbar(true);
                    #[cfg(target_os = "macos")]
                    let builder = builder.initialization_script_for_all_frames(YT_IFRAME_MEDIA_SESSION_SCRIPT);
                    let _ = builder.build();
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    #[cfg(target_os = "macos")]
                    {
                        api.prevent_close();
                        let _ = window.hide();
                    }
                    #[cfg(not(target_os = "macos"))]
                    {
                        let _ = api;
                        let app = window.app_handle();
                        if let Some(w) = app.get_webview_window("yt-engine") {
                            let _ = w.destroy();
                        }
                        app.exit(0);
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            search_yt_music,
            get_search_suggestions,
            match_yt_music_track,
            import_playlist_url,
            translate_lyrics,
            get_yt_music_home,
            get_up_next,
            fetch_lyrics,
            search_lyrics_candidates,
            fetch_image_data_url,
            save_poster_png,
            is_yt_engine_ready,
            reload_yt_engine,
            yt_command,
            native_features::update_os_media,
            native_features::update_discord_rpc,
            native_features::clear_discord_rpc,
            native_features::check_for_update,
            native_features::install_app_update,
            library_offline::pick_music_folder,
            library_offline::get_default_music_dir,
            library_offline::scan_local_music_folder,
            library_offline::resolve_local_paths,
            library_offline::check_ytdlp_status,
            library_offline::list_offline_tracks,
            library_offline::cache_track_offline,
            library_offline::remove_offline_track,
            jam_relay::jam_publish,
            jam_relay::jam_poll,
            library_offline::inspect_audio_files
        ])
        .build(tauri::generate_context!())
        .expect("error while building Wav");

    app.run(|app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            if let Some(w) = app_handle.get_webview_window("yt-engine") {
                let _ = w.destroy();
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_decode_html_entities() {
        assert_eq!(
            decode_html_entities("Don&#8217;t &amp; Won&#x2019;t &lt;3"),
            "Don\u{2019}t & Won\u{2019}t <3"
        );
    }

    #[test]
    fn test_extract_query_param() {
        assert_eq!(
            extract_query_param("https://music.youtube.com/playlist?mylist=BAD&list=PL123&x=1", "list"),
            Some("PL123".to_string())
        );
        assert_eq!(
            extract_query_param("https://music.youtube.com/watch?playlist=NOPE", "list"),
            None
        );
    }

    #[test]
    fn test_blocked_image_hosts() {
        assert!(is_blocked_image_host("127.0.0.1"));
        assert!(is_blocked_image_host("localhost"));
        assert!(is_blocked_image_host("192.168.1.1"));
        assert!(is_blocked_image_host("10.0.0.5"));
        assert!(!is_blocked_image_host("i.ytimg.com"));
        assert!(!is_blocked_image_host("lh3.googleusercontent.com"));
    }
}
