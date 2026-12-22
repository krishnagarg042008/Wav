use base64::{engine::general_purpose, Engine as _};
use lofty::file::{AudioFile, TaggedFileExt};
use lofty::tag::Accessor;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Mutex, OnceLock};
use tauri::{AppHandle, Emitter, State};
use walkdir::WalkDir;

pub struct MediaServerPort(pub u16);

static OFFLINE_INDEX_LOCK: Mutex<()> = Mutex::new(());
static YTDLP_CACHE: OnceLock<(String, Option<String>)> = OnceLock::new();

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ScannedLocalTrack {
    pub path: String,
    pub stream_url: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration_sec: u64,
    pub duration_text: String,
    pub format: String,
    pub cover_data_url: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct OfflineTrackEntry {
    pub yt_id: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration_text: String,
    pub thumbnail: Option<String>,
    pub file_path: String,
    pub stream_url: String,
    pub size_mb: f64,
    pub cached_at: u64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct YtdlpStatus {
    pub installed: bool,
    pub path: Option<String>,
    pub version: Option<String>,
}

fn quiet_command(program: &str) -> Command {
    #[allow(unused_mut)]
    let mut cmd = Command::new(program);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    cmd
}

fn is_allowed_audio_ext(path: &Path) -> bool {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    matches!(
        ext.as_str(),
        "flac" | "mp3" | "wav" | "m4a" | "ogg" | "aac" | "opus" | "webm"
    )
}

fn mime_for_audio(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase()
        .as_str()
    {
        "flac" => "audio/flac",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "m4a" | "aac" => "audio/mp4",
        "ogg" | "opus" => "audio/ogg",
        "webm" => "audio/webm",
        _ => "application/octet-stream",
    }
}

pub fn make_stream_url(port: u16, file_path: &str) -> String {
    let encoded = general_purpose::URL_SAFE_NO_PAD.encode(file_path.as_bytes());
    format!("http://127.0.0.1:{}/media?p={}", port, encoded)
}

pub fn make_cover_url(port: u16, file_path: &str) -> String {
    let encoded = general_purpose::URL_SAFE_NO_PAD.encode(file_path.as_bytes());
    format!("http://127.0.0.1:{}/cover?p={}", port, encoded)
}

fn format_duration_sec(sec: u64) -> String {
    let m = sec / 60;
    let s = sec % 60;
    format!("{}:{:02}", m, s)
}

// =========================================================
// 1. LOCAL HTTP RANGE MEDIA + COVER SERVER
// =========================================================

pub fn start_media_server() -> u16 {
    let listener = match std::net::TcpListener::bind("127.0.0.1:0") {
        Ok(l) => l,
        Err(_) => return 0,
    };
    let port = listener.local_addr().map(|a| a.port()).unwrap_or(0);

    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            std::thread::spawn(move || {
                let _ = handle_media_request(stream);
            });
        }
    });

    port
}

fn handle_media_request(mut stream: std::net::TcpStream) -> std::io::Result<()> {
    let _ = stream.set_read_timeout(Some(std::time::Duration::from_secs(3)));
    let mut buf = [0u8; 4096];
    let n = stream.read(&mut buf)?;
    if n == 0 {
        return Ok(());
    }

    let req = String::from_utf8_lossy(&buf[..n]);
    let first_line = req.lines().next().unwrap_or("");
    let mut parts = first_line.split_whitespace();
    let method = parts.next().unwrap_or("GET");
    let target = parts.next().unwrap_or("/");

    if method == "OPTIONS" {
        let resp = "HTTP/1.1 204 No Content\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, HEAD, OPTIONS\r\nAccess-Control-Allow-Headers: Range\r\nConnection: close\r\n\r\n";
        stream.write_all(resp.as_bytes())?;
        return Ok(());
    }

    let is_cover = target.starts_with("/cover?");
    let encoded_path = target
        .split("?p=")
        .nth(1)
        .map(|s| s.split('&').next().unwrap_or(""))
        .unwrap_or("");

    let decoded = match general_purpose::URL_SAFE_NO_PAD.decode(encoded_path) {
        Ok(bytes) => String::from_utf8_lossy(&bytes).to_string(),
        Err(_) => {
            let _ = stream.write_all(b"HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
            return Ok(());
        }
    };

    let path = PathBuf::from(&decoded);
    if !path.is_file() || !is_allowed_audio_ext(&path) {
        let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
        return Ok(());
    }

    if is_cover {
        if let Ok(tagged) = lofty::read_from_path(&path) {
            if let Some(tag) = tagged.primary_tag().or_else(|| tagged.first_tag()) {
                if let Some(pic) = tag.pictures().first() {
                    let data = pic.data();
                    if !data.is_empty() && data.len() <= 6_000_000 {
                        let mime = pic
                            .mime_type()
                            .map(|m| m.as_str())
                            .unwrap_or("image/jpeg");
                        let header = format!(
                            "HTTP/1.1 200 OK\r\nContent-Type: {}\r\nContent-Length: {}\r\nCache-Control: public, max-age=86400\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n",
                            mime,
                            data.len()
                        );
                        stream.write_all(header.as_bytes())?;
                        if method != "HEAD" {
                            stream.write_all(data)?;
                        }
                        let _ = stream.flush();
                        return Ok(());
                    }
                }
            }
        }
        let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
        return Ok(());
    }

    let mut file = File::open(&path)?;
    let total_len = file.metadata()?.len();
    let mime = mime_for_audio(&path);

    let mut range_start: u64 = 0;
    let mut range_end: u64 = total_len.saturating_sub(1);
    let mut has_range = false;

    for line in req.lines() {
        if let Some((k, v)) = line.split_once(':') {
            if k.trim().eq_ignore_ascii_case("range") {
                if let Some(spec) = v.trim().strip_prefix("bytes=") {
                    let mut r = spec.split('-');
                    let s_str = r.next().unwrap_or("").trim();
                    let e_str = r.next().unwrap_or("").trim();
                    if s_str.is_empty() && !e_str.is_empty() {
                        if let Ok(suffix) = e_str.parse::<u64>() {
                            if total_len > 0 && suffix > 0 {
                                range_start = total_len.saturating_sub(suffix);
                                range_end = total_len - 1;
                                has_range = true;
                            }
                        }
                    } else {
                        if let Ok(s) = s_str.parse::<u64>() {
                            range_start = s.min(total_len.saturating_sub(1));
                            has_range = true;
                        }
                        if let Ok(e) = e_str.parse::<u64>() {
                            range_end = e.min(total_len.saturating_sub(1));
                        }
                    }
                }
            }
        }
    }

    if range_end < range_start {
        range_end = total_len.saturating_sub(1);
    }
    let chunk_len = if total_len == 0 {
        0
    } else {
        range_end - range_start + 1
    };

    let header = if has_range {
        format!(
            "HTTP/1.1 206 Partial Content\r\nContent-Type: {}\r\nContent-Length: {}\r\nContent-Range: bytes {}-{}/{}\r\nAccept-Ranges: bytes\r\nAccess-Control-Allow-Origin: *\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n",
            mime, chunk_len, range_start, range_end, total_len
        )
    } else {
        format!(
            "HTTP/1.1 200 OK\r\nContent-Type: {}\r\nContent-Length: {}\r\nAccept-Ranges: bytes\r\nAccess-Control-Allow-Origin: *\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n",
            mime, total_len
        )
    };

    stream.write_all(header.as_bytes())?;
    if method == "HEAD" || chunk_len == 0 {
        return Ok(());
    }

    file.seek(SeekFrom::Start(range_start))?;
    let mut remaining = chunk_len;
    let mut chunk = [0u8; 65536];
    while remaining > 0 {
        let to_read = (remaining as usize).min(chunk.len());
        let read_n = file.read(&mut chunk[..to_read])?;
        if read_n == 0 {
            break;
        }
        stream.write_all(&chunk[..read_n])?;
        remaining -= read_n as u64;
    }
    let _ = stream.flush();
    Ok(())
}

// =========================================================
// 2. LOCAL MUSIC FOLDER AUTO-SCANNER (non-blocking)
// =========================================================

#[tauri::command]
pub async fn pick_music_folder() -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(|| -> Result<Option<String>, String> {
        #[cfg(target_os = "macos")]
        {
            let out = Command::new("osascript")
                .args([
                    "-e",
                    "try",
                    "-e",
                    "POSIX path of (choose folder with prompt \"Select your local music folder for Wav\")",
                    "-e",
                    "on error",
                    "-e",
                    "return \"\"",
                    "-e",
                    "end try",
                ])
                .output()
                .map_err(|e| format!("Folder dialog failed: {}", e))?;

            let p = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if p.is_empty() {
                Ok(None)
            } else {
                Ok(Some(p))
            }
        }

        #[cfg(target_os = "windows")]
        {
            let ps_script = "Add-Type -AssemblyName System.Windows.Forms; $f = New-Object System.Windows.Forms.FolderBrowserDialog; $f.Description = 'Select your local music folder for Wav'; if ($f.ShowDialog() -eq 'OK') { Write-Output $f.SelectedPath }";
            let out = quiet_command("powershell")
                .args(["-NoProfile", "-STA", "-Command", ps_script])
                .output()
                .map_err(|e| format!("Folder dialog failed: {}", e))?;

            let p = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if p.is_empty() {
                Ok(None)
            } else {
                Ok(Some(p))
            }
        }

        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        {
            Ok(None)
        }
    })
    .await
    .map_err(|e| format!("Folder picker task error: {}", e))?
}

#[tauri::command]
pub fn get_default_music_dir() -> Option<String> {
    let home = std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .ok()?;
    let music = PathBuf::from(home).join("Music");
    if music.is_dir() {
        Some(music.to_string_lossy().to_string())
    } else {
        None
    }
}

#[tauri::command]
pub async fn scan_local_music_folder(
    folder: String,
    port_state: State<'_, MediaServerPort>,
) -> Result<Vec<ScannedLocalTrack>, String> {
    let port = port_state.0;
    tauri::async_runtime::spawn_blocking(move || -> Result<Vec<ScannedLocalTrack>, String> {
        let dir = PathBuf::from(folder.trim());
        if !dir.is_dir() {
            return Err("Folder exist nahi karta.".to_string());
        }

        let mut tracks: Vec<ScannedLocalTrack> = Vec::new();

        for entry in WalkDir::new(&dir)
            .follow_links(false)
            .max_depth(6)
            .into_iter()
            .filter_map(|e| e.ok())
        {
            if tracks.len() >= 400 {
                break;
            }
            let path = entry.path();
            if !path.is_file() || !is_allowed_audio_ext(path) {
                continue;
            }

            let file_str = path.to_string_lossy().to_string();
            let fallback_title = path
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("Unknown Track")
                .to_string();
            let format = path
                .extension()
                .and_then(|s| s.to_str())
                .unwrap_or("AUDIO")
                .to_uppercase();

            let mut title = fallback_title;
            let mut artist = "Local Library".to_string();
            let mut album = dir
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("Local Music")
                .to_string();
            let mut duration_sec: u64 = 0;
            let mut cover_data_url: Option<String> = None;

            if let Ok(tagged) = lofty::read_from_path(path) {
                duration_sec = tagged.properties().duration().as_secs();
                if let Some(tag) = tagged.primary_tag().or_else(|| tagged.first_tag()) {
                    if let Some(t) = tag.title() {
                        let clean = t.trim();
                        if !clean.is_empty() {
                            title = clean.to_string();
                        }
                    }
                    if let Some(a) = tag.artist() {
                        let clean = a.trim();
                        if !clean.is_empty() {
                            artist = clean.to_string();
                        }
                    }
                    if let Some(al) = tag.album() {
                        let clean = al.trim();
                        if !clean.is_empty() {
                            album = clean.to_string();
                        }
                    }
                    if let Some(pic) = tag.pictures().first() {
                        if !pic.data().is_empty() && pic.data().len() <= 6_000_000 {
                            cover_data_url = Some(make_cover_url(port, &file_str));
                        }
                    }
                }
            }

            tracks.push(ScannedLocalTrack {
                path: file_str.clone(),
                stream_url: make_stream_url(port, &file_str),
                title,
                artist,
                album,
                duration_sec,
                duration_text: if duration_sec > 0 {
                    format_duration_sec(duration_sec)
                } else {
                    String::new()
                },
                format,
                cover_data_url,
            });
        }

        tracks.sort_by(|a, b| a.title.to_lowercase().cmp(&b.title.to_lowercase()));
        Ok(tracks)
    })
    .await
    .map_err(|e| format!("Scan task error: {}", e))?
}

// =========================================================
// 3. SMART OFFLINE CACHE (non-blocking yt-dlp Vault)
// =========================================================

fn offline_cache_dir() -> Result<PathBuf, String> {
    let home = std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .map_err(|_| "Home directory not found".to_string())?;
    let dir = PathBuf::from(home).join(".wav_offline_cache");
    fs::create_dir_all(&dir).map_err(|e| format!("Cache dir error: {}", e))?;
    Ok(dir)
}

fn find_ytdlp_binary() -> Option<String> {
    #[cfg(target_os = "macos")]
    let candidates: Vec<String> = {
        let mut v = vec![
            "yt-dlp".to_string(),
            "/opt/homebrew/bin/yt-dlp".to_string(),
            "/usr/local/bin/yt-dlp".to_string(),
        ];
        if let Ok(home) = std::env::var("HOME") {
            v.push(format!("{}/.local/bin/yt-dlp", home));
        }
        v
    };

    #[cfg(target_os = "windows")]
    let candidates: Vec<String> = {
        let mut v = vec!["yt-dlp.exe".to_string(), "yt-dlp".to_string()];
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            v.push(format!(r"{}\Microsoft\WinGet\Links\yt-dlp.exe", local));
        }
        v
    };

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let candidates = vec!["yt-dlp".to_string()];

    for bin in candidates {
        if let Ok(out) = quiet_command(&bin).arg("--version").output() {
            if out.status.success() {
                return Some(bin);
            }
        }
    }
    None
}

fn resolve_ytdlp() -> Option<(String, Option<String>)> {
    if let Some(cached) = YTDLP_CACHE.get() {
        let abs = Path::new(&cached.0).is_absolute();
        if !abs || Path::new(&cached.0).is_file() {
            return Some(cached.clone());
        }
    }
    let bin = find_ytdlp_binary()?;
    let ver = quiet_command(&bin)
        .arg("--version")
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string());
    let _ = YTDLP_CACHE.set((bin.clone(), ver.clone()));
    Some((bin, ver))
}

#[tauri::command]
pub fn check_ytdlp_status() -> YtdlpStatus {
    if let Some((bin, ver)) = resolve_ytdlp() {
        YtdlpStatus {
            installed: true,
            path: Some(bin),
            version: ver,
        }
    } else {
        YtdlpStatus {
            installed: false,
            path: None,
            version: None,
        }
    }
}

fn load_offline_index(dir: &Path) -> Vec<OfflineTrackEntry> {
    let idx = dir.join("index.json");
    if let Ok(raw) = fs::read_to_string(idx) {
        if let Ok(list) = serde_json::from_str::<Vec<OfflineTrackEntry>>(&raw) {
            return list;
        }
    }
    vec![]
}

fn save_offline_index(dir: &Path, list: &[OfflineTrackEntry]) -> Result<(), String> {
    let idx = dir.join("index.json");
    let raw = serde_json::to_string_pretty(list).map_err(|e| e.to_string())?;
    fs::write(idx, raw).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn list_offline_tracks(port_state: State<MediaServerPort>) -> Result<Vec<OfflineTrackEntry>, String> {
    let port = port_state.0;
    let dir = offline_cache_dir()?;
    let mut entries = load_offline_index(&dir);
    entries.retain(|e| PathBuf::from(&e.file_path).is_file());
    for e in &mut entries {
        e.stream_url = make_stream_url(port, &e.file_path);
    }
    let _ = save_offline_index(&dir, &entries);
    Ok(entries)
}

#[tauri::command]
pub async fn cache_track_offline(
    app: AppHandle,
    port_state: State<'_, MediaServerPort>,
    yt_id: String,
    title: String,
    artist: String,
    album: String,
    duration_text: String,
    thumbnail: Option<String>,
) -> Result<OfflineTrackEntry, String> {
    let port = port_state.0;
    tauri::async_runtime::spawn_blocking(move || -> Result<OfflineTrackEntry, String> {
        let dir = offline_cache_dir()?;
        let safe_id: String = yt_id
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
            .collect();
        if safe_id.is_empty() {
            return Err("Invalid track ID.".to_string());
        }

        {
            let _guard = OFFLINE_INDEX_LOCK.lock().unwrap_or_else(|e| e.into_inner());
            let index = load_offline_index(&dir);
            if let Some(existing) = index
                .iter()
                .find(|e| e.yt_id == safe_id && PathBuf::from(&e.file_path).is_file())
            {
                let mut cloned = existing.clone();
                cloned.stream_url = make_stream_url(port, &cloned.file_path);
                return Ok(cloned);
            }
        }

        let (bin, _) = resolve_ytdlp().ok_or_else(|| {
            #[cfg(target_os = "macos")]
            {
                "Offline audio caching ke liye yt-dlp chahiye (~/.local/bin/yt-dlp ya brew install yt-dlp)."
                    .to_string()
            }
            #[cfg(target_os = "windows")]
            {
                "Offline audio caching ke liye yt-dlp chahiye (winget install yt-dlp.yt-dlp)."
                    .to_string()
            }
            #[cfg(not(any(target_os = "macos", target_os = "windows")))]
            {
                "yt-dlp install karo offline audio caching ke liye.".to_string()
            }
        })?;

        let _ = app.emit(
            "wav-offline-status",
            json!({ "ytId": safe_id, "status": "downloading" }),
        );

        let out_tmpl = dir
            .join(format!("{}.%(ext)s", safe_id))
            .to_string_lossy()
            .to_string();
        let yt_url = format!("https://www.youtube.com/watch?v={}", safe_id);

        let status = quiet_command(&bin)
            .args([
                "-f",
                "bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio",
                "--no-playlist",
                "--no-warnings",
                "-o",
                &out_tmpl,
                &yt_url,
            ])
            .output()
            .map_err(|e| format!("yt-dlp run failed: {}", e))?;

        if !status.status.success() {
            if let Ok(rd) = fs::read_dir(&dir) {
                for entry in rd.flatten() {
                    let p = entry.path();
                    let name = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
                    if name.starts_with(&format!("{}.", safe_id)) && name.ends_with(".part") {
                        let _ = fs::remove_file(&p);
                    }
                }
            }
            let err = String::from_utf8_lossy(&status.stderr);
            return Err(format!(
                "Offline cache failed: {}",
                err.lines().next().unwrap_or("yt-dlp error")
            ));
        }

        let mut found_file: Option<PathBuf> = None;
        if let Ok(rd) = fs::read_dir(&dir) {
            for entry in rd.flatten() {
                let p = entry.path();
                if p.file_stem().and_then(|s| s.to_str()) == Some(safe_id.as_str())
                    && is_allowed_audio_ext(&p)
                {
                    found_file = Some(p);
                    break;
                }
            }
        }

        let audio_path =
            found_file.ok_or_else(|| "Downloaded audio file not found.".to_string())?;
        let size_bytes = fs::metadata(&audio_path).map(|m| m.len()).unwrap_or(0);
        let size_mb = ((size_bytes as f64 / (1024.0 * 1024.0)) * 100.0).round() / 100.0;
        let file_str = audio_path.to_string_lossy().to_string();
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);

        let entry = OfflineTrackEntry {
            yt_id: safe_id.clone(),
            title,
            artist,
            album,
            duration_text,
            thumbnail,
            file_path: file_str.clone(),
            stream_url: make_stream_url(port, &file_str),
            size_mb,
            cached_at: now,
        };

        {
            let _guard = OFFLINE_INDEX_LOCK.lock().unwrap_or_else(|e| e.into_inner());
            let mut index = load_offline_index(&dir);
            index.retain(|e| e.yt_id != safe_id);
            index.insert(0, entry.clone());
            save_offline_index(&dir, &index)?;
        }

        let _ = app.emit(
            "wav-offline-status",
            json!({ "ytId": safe_id, "status": "done" }),
        );

        Ok(entry)
    })
    .await
    .map_err(|e| format!("Cache task error: {}", e))?
}

#[tauri::command]
pub fn remove_offline_track(yt_id: String) -> Result<(), String> {
    let dir = offline_cache_dir()?;
    let _guard = OFFLINE_INDEX_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut index = load_offline_index(&dir);
    for e in index.iter().filter(|e| e.yt_id == yt_id) {
        let _ = fs::remove_file(&e.file_path);
    }
    index.retain(|e| e.yt_id != yt_id);
    save_offline_index(&dir, &index)?;
    Ok(())
}


#[tauri::command]
pub async fn inspect_audio_files(
    paths: Vec<String>,
    port_state: State<'_, MediaServerPort>,
) -> Result<Vec<ScannedLocalTrack>, String> {
    let port = port_state.0;
    tauri::async_runtime::spawn_blocking(move || -> Result<Vec<ScannedLocalTrack>, String> {
        let mut candidates: Vec<PathBuf> = Vec::new();
        for raw in paths {
            let p = PathBuf::from(raw.trim());
            if p.is_file() && is_allowed_audio_ext(&p) {
                candidates.push(p);
            } else if p.is_dir() {
                for entry in WalkDir::new(&p)
                    .follow_links(false)
                    .max_depth(4)
                    .into_iter()
                    .filter_map(|e| e.ok())
                {
                    if candidates.len() >= 200 {
                        break;
                    }
                    let ep = entry.path();
                    if ep.is_file() && is_allowed_audio_ext(ep) {
                        candidates.push(ep.to_path_buf());
                    }
                }
            }
            if candidates.len() >= 200 {
                break;
            }
        }

        let mut tracks: Vec<ScannedLocalTrack> = Vec::new();
        for path in candidates {
            let file_str = path.to_string_lossy().to_string();
            let fallback_title = path
                .file_stem()
                .and_then(|x| x.to_str())
                .unwrap_or("Unknown Track")
                .to_string();
            let format = path
                .extension()
                .and_then(|x| x.to_str())
                .unwrap_or("AUDIO")
                .to_uppercase();

            let mut title = fallback_title;
            let mut artist = "Local File".to_string();
            let mut album = path
                .parent()
                .and_then(|p| p.file_name())
                .and_then(|n| n.to_str())
                .unwrap_or("Dropped Music")
                .to_string();
            let mut duration_sec: u64 = 0;
            let mut cover_data_url: Option<String> = None;

            if let Ok(tagged) = lofty::read_from_path(&path) {
                duration_sec = tagged.properties().duration().as_secs();
                if let Some(tag) = tagged.primary_tag().or_else(|| tagged.first_tag()) {
                    if let Some(t) = tag.title() {
                        let clean = t.trim();
                        if !clean.is_empty() {
                            title = clean.to_string();
                        }
                    }
                    if let Some(a) = tag.artist() {
                        let clean = a.trim();
                        if !clean.is_empty() {
                            artist = clean.to_string();
                        }
                    }
                    if let Some(al) = tag.album() {
                        let clean = al.trim();
                        if !clean.is_empty() {
                            album = clean.to_string();
                        }
                    }
                    if let Some(pic) = tag.pictures().first() {
                        if !pic.data().is_empty() && pic.data().len() <= 6_000_000 {
                            cover_data_url = Some(make_cover_url(port, &file_str));
                        }
                    }
                }
            }

            tracks.push(ScannedLocalTrack {
                path: file_str.clone(),
                stream_url: make_stream_url(port, &file_str),
                title,
                artist,
                album,
                duration_sec,
                duration_text: if duration_sec > 0 {
                    format_duration_sec(duration_sec)
                } else {
                    String::new()
                },
                format,
                cover_data_url,
            });
        }

        Ok(tracks)
    })
    .await
    .map_err(|e| format!("Inspect task error: {}", e))?
}
