use base64::{engine::general_purpose, Engine as _};
use lofty::file::{AudioFile, TaggedFileExt};
use lofty::tag::Accessor;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::hash_map::RandomState;
use std::collections::HashSet;
use std::fs::{self, File};
use std::hash::{BuildHasher, Hasher};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, State};
use walkdir::WalkDir;

pub struct MediaServerPort(pub u16);

const MAX_MEDIA_CONNS: usize = 64;
const MAX_HEADER_BYTES: usize = 16_384;
const MAX_SCAN_TRACKS: usize = 400;
const MAX_INSPECT_TRACKS: usize = 200;
const YTDLP_TIMEOUT: Duration = Duration::from_secs(180);

static OFFLINE_INDEX_LOCK: Mutex<()> = Mutex::new(());
static INFLIGHT_DOWNLOADS: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
static ALLOWED_ROOTS: OnceLock<Mutex<HashSet<PathBuf>>> = OnceLock::new();
static ALLOWED_FILES: OnceLock<Mutex<HashSet<PathBuf>>> = OnceLock::new();
static MEDIA_TOKEN: OnceLock<String> = OnceLock::new();
static ACTIVE_MEDIA_CONNS: AtomicUsize = AtomicUsize::new(0);
static TEMP_FILE_SEQ: AtomicU64 = AtomicU64::new(1);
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
pub struct ResolvedLocalUrls {
    pub path: String,
    pub stream_url: String,
    pub cover_url: Option<String>,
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

struct ConnGuard;
impl Drop for ConnGuard {
    fn drop(&mut self) {
        ACTIVE_MEDIA_CONNS.fetch_sub(1, Ordering::Relaxed);
    }
}

struct DownloadGuard(String);
impl Drop for DownloadGuard {
    fn drop(&mut self) {
        if let Some(m) = INFLIGHT_DOWNLOADS.get() {
            if let Ok(mut set) = m.lock() {
                set.remove(&self.0);
            }
        }
    }
}

fn generate_hex_token() -> String {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let pid = std::process::id();
    let mut h1 = RandomState::new().build_hasher();
    h1.write_u128(now);
    h1.write_u32(pid);
    let mut h2 = RandomState::new().build_hasher();
    h2.write_u64(h1.finish());
    h2.write_u128(now.rotate_left(17));
    format!("{:016x}{:016x}", h1.finish(), h2.finish())
}

fn media_token() -> &'static str {
    MEDIA_TOKEN.get_or_init(generate_hex_token).as_str()
}

fn constant_time_eq(a: &str, b: &str) -> bool {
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

fn allowed_roots() -> &'static Mutex<HashSet<PathBuf>> {
    ALLOWED_ROOTS.get_or_init(|| Mutex::new(HashSet::new()))
}

fn allowed_files() -> &'static Mutex<HashSet<PathBuf>> {
    ALLOWED_FILES.get_or_init(|| Mutex::new(HashSet::new()))
}

fn allow_root_dir(dir: &Path) {
    if let Ok(canon) = fs::canonicalize(dir) {
        let mut set = allowed_roots().lock().unwrap_or_else(|e| e.into_inner());
        set.insert(canon);
    }
}

fn allow_audio_file(path: &Path) {
    if let Ok(canon) = fs::canonicalize(path) {
        let mut set = allowed_files().lock().unwrap_or_else(|e| e.into_inner());
        set.insert(canon);
    }
}

fn is_path_allowed(path: &Path) -> bool {
    let canon = match fs::canonicalize(path) {
        Ok(c) => c,
        Err(_) => return false,
    };
    if let Ok(files) = allowed_files().lock() {
        if files.contains(&canon) {
            return true;
        }
    }
    if let Ok(roots) = allowed_roots().lock() {
        if roots.iter().any(|r| canon.starts_with(r)) {
            return true;
        }
    }
    false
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

#[cfg(target_os = "macos")]
fn apply_augmented_path(cmd: &mut Command) {
    let current = std::env::var("PATH").unwrap_or_default();
    let mut parts: Vec<String> = vec![
        "/opt/homebrew/bin".to_string(),
        "/usr/local/bin".to_string(),
    ];
    if let Ok(home) = std::env::var("HOME") {
        parts.push(format!("{}/.local/bin", home));
    }
    if !current.is_empty() {
        parts.push(current);
    }
    cmd.env("PATH", parts.join(":"));
}

#[cfg(not(target_os = "macos"))]
fn apply_augmented_path(_cmd: &mut Command) {}

fn sanitize_yt_id(yt_id: &str) -> String {
    yt_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect()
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
    format!("http://127.0.0.1:{}/media?p={}&t={}", port, encoded, media_token())
}

pub fn make_cover_url(port: u16, file_path: &str) -> String {
    let encoded = general_purpose::URL_SAFE_NO_PAD.encode(file_path.as_bytes());
    format!("http://127.0.0.1:{}/cover?p={}&t={}", port, encoded, media_token())
}

fn format_duration_sec(sec: u64) -> String {
    let m = sec / 60;
    let s = sec % 60;
    format!("{}:{:02}", m, s)
}

fn query_param_value<'a>(target: &'a str, key: &str) -> Option<&'a str> {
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

fn is_allowed_origin(origin: &str) -> bool {
    matches!(
        origin,
        "tauri://localhost"
            | "http://tauri.localhost"
            | "https://tauri.localhost"
            | "http://localhost:1420"
            | "http://127.0.0.1:1420"
    )
}

enum ParsedRange {
    None,
    Partial { start: u64, end: u64 },
    Unsatisfiable,
}

fn parse_range_header(header_val: &str, total_len: u64) -> ParsedRange {
    let spec = match header_val.trim().strip_prefix("bytes=") {
        Some(s) => s.trim(),
        None => return ParsedRange::None,
    };
    // Only handle single range spec
    let first = spec.split(',').next().unwrap_or("").trim();
    let (s_str, e_str) = match first.split_once('-') {
        Some((a, b)) => (a.trim(), b.trim()),
        None => return ParsedRange::None,
    };
    if total_len == 0 {
        return ParsedRange::Unsatisfiable;
    }
    if s_str.is_empty() && !e_str.is_empty() {
        let suffix = match e_str.parse::<u64>() {
            Ok(v) if v > 0 => v,
            _ => return ParsedRange::Unsatisfiable,
        };
        let start = total_len.saturating_sub(suffix);
        return ParsedRange::Partial {
            start,
            end: total_len - 1,
        };
    }
    if !s_str.is_empty() {
        let start = match s_str.parse::<u64>() {
            Ok(v) => v,
            Err(_) => return ParsedRange::Unsatisfiable,
        };
        if start >= total_len {
            return ParsedRange::Unsatisfiable;
        }
        let end = if e_str.is_empty() {
            total_len - 1
        } else {
            match e_str.parse::<u64>() {
                Ok(v) => v.min(total_len - 1),
                Err(_) => return ParsedRange::Unsatisfiable,
            }
        };
        if end < start {
            return ParsedRange::Unsatisfiable;
        }
        return ParsedRange::Partial { start, end };
    }
    ParsedRange::None
}

// =========================================================
// 1. LOCAL HTTP RANGE MEDIA + COVER SERVER
// =========================================================

pub fn start_media_server() -> u16 {
    let _ = media_token();
    if let Ok(dir) = offline_cache_dir() {
        allow_root_dir(&dir);
    }

    let listener = match std::net::TcpListener::bind("127.0.0.1:0") {
        Ok(l) => l,
        Err(e) => {
            eprintln!("[Wav] Media server bind failed: {}", e);
            return 0;
        }
    };
    let port = listener.local_addr().map(|a| a.port()).unwrap_or(0);

    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            if ACTIVE_MEDIA_CONNS.fetch_add(1, Ordering::Relaxed) >= MAX_MEDIA_CONNS {
                ACTIVE_MEDIA_CONNS.fetch_sub(1, Ordering::Relaxed);
                drop(stream);
                continue;
            }
            std::thread::spawn(move || {
                let _guard = ConnGuard;
                let _ = handle_media_request(stream);
            });
        }
    });

    port
}

fn read_http_headers(stream: &mut std::net::TcpStream) -> std::io::Result<Option<String>> {
    let mut raw = Vec::with_capacity(2048);
    let mut buf = [0u8; 2048];
    loop {
        if let Some(pos) = raw.windows(4).position(|w| w == b"\r\n\r\n") {
            return Ok(Some(String::from_utf8_lossy(&raw[..pos]).into_owned()));
        }
        if raw.len() >= MAX_HEADER_BYTES {
            return Ok(None);
        }
        let n = stream.read(&mut buf)?;
        if n == 0 {
            return Ok(None);
        }
        raw.extend_from_slice(&buf[..n]);
    }
}

fn handle_media_request(mut stream: std::net::TcpStream) -> std::io::Result<()> {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(15)));

    let req = match read_http_headers(&mut stream)? {
        Some(r) => r,
        None => {
            let _ = stream.write_all(b"HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
            return Ok(());
        }
    };

    let first_line = req.lines().next().unwrap_or("");
    let mut parts = first_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let target = parts.next().unwrap_or("/");

    let mut origin: Option<&str> = None;
    let mut range_header: Option<&str> = None;
    for line in req.lines().skip(1) {
        if let Some((k, v)) = line.split_once(':') {
            let kt = k.trim();
            if kt.eq_ignore_ascii_case("origin") {
                origin = Some(v.trim());
            } else if kt.eq_ignore_ascii_case("range") {
                range_header = Some(v.trim());
            }
        }
    }

    let cors_headers = match origin {
        Some(o) if is_allowed_origin(o) => {
            format!("Access-Control-Allow-Origin: {}\r\nVary: Origin\r\n", o)
        }
        Some(_) => {
            let _ = stream.write_all(b"HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
            return Ok(());
        }
        None => String::new(),
    };

    if method == "OPTIONS" {
        let resp = format!(
            "HTTP/1.1 204 No Content\r\n{}Access-Control-Allow-Methods: GET, HEAD, OPTIONS\r\nAccess-Control-Allow-Headers: Range\r\nConnection: close\r\n\r\n",
            cors_headers
        );
        stream.write_all(resp.as_bytes())?;
        return Ok(());
    }

    if method != "GET" && method != "HEAD" {
        let _ = stream.write_all(b"HTTP/1.1 405 Method Not Allowed\r\nConnection: close\r\n\r\n");
        return Ok(());
    }

    let path_only = target.split_once('?').map(|(p, _)| p).unwrap_or(target);
    let is_cover = match path_only {
        "/cover" => true,
        "/media" => false,
        _ => {
            let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
            return Ok(());
        }
    };

    let provided_token = query_param_value(target, "t").unwrap_or("");
    if !constant_time_eq(provided_token, media_token()) {
        let _ = stream.write_all(b"HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
        return Ok(());
    }

    let encoded_path = query_param_value(target, "p").unwrap_or("");
    let decoded = match general_purpose::URL_SAFE_NO_PAD.decode(encoded_path) {
        Ok(bytes) => match String::from_utf8(bytes) {
            Ok(s) => s,
            Err(_) => {
                let _ = stream.write_all(b"HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
                return Ok(());
            }
        },
        Err(_) => {
            let _ = stream.write_all(b"HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
            return Ok(());
        }
    };

    let path = PathBuf::from(&decoded);
    if !path.is_file() || !is_allowed_audio_ext(&path) || !is_path_allowed(&path) {
        let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
        return Ok(());
    }

    if is_cover {
        if let Ok(tagged) = lofty::read_from_path(&path) {
            if let Some(tag) = tagged.primary_tag().or_else(|| tagged.first_tag()) {
                if let Some(pic) = tag.pictures().first() {
                    let data = pic.data();
                    if !data.is_empty() && data.len() <= 6_000_000 {
                        let raw_mime = pic
                            .mime_type()
                            .map(|m| m.as_str())
                            .unwrap_or("image/jpeg");
                        let mime = if raw_mime.starts_with("image/") {
                            raw_mime
                        } else {
                            "image/jpeg"
                        };
                        let header = format!(
                            "HTTP/1.1 200 OK\r\nContent-Type: {}\r\nContent-Length: {}\r\nCache-Control: private, max-age=86400\r\n{}Connection: close\r\n\r\n",
                            mime,
                            data.len(),
                            cors_headers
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

    let (range_start, range_end, is_partial) = match range_header {
        Some(rv) => match parse_range_header(rv, total_len) {
            ParsedRange::Partial { start, end } => (start, end, true),
            ParsedRange::Unsatisfiable => {
                let resp = format!(
                    "HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */{}\r\n{}Connection: close\r\n\r\n",
                    total_len, cors_headers
                );
                stream.write_all(resp.as_bytes())?;
                return Ok(());
            }
            ParsedRange::None => (0, total_len.saturating_sub(1), false),
        },
        None => (0, total_len.saturating_sub(1), false),
    };

    let chunk_len = if total_len == 0 {
        0
    } else {
        range_end - range_start + 1
    };

    let header = if is_partial {
        format!(
            "HTTP/1.1 206 Partial Content\r\nContent-Type: {}\r\nContent-Length: {}\r\nContent-Range: bytes {}-{}/{}\r\nAccept-Ranges: bytes\r\n{}Cache-Control: no-cache\r\nConnection: close\r\n\r\n",
            mime, chunk_len, range_start, range_end, total_len, cors_headers
        )
    } else {
        format!(
            "HTTP/1.1 200 OK\r\nContent-Type: {}\r\nContent-Length: {}\r\nAccept-Ranges: bytes\r\n{}Cache-Control: no-cache\r\nConnection: close\r\n\r\n",
            mime, total_len, cors_headers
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
pub fn resolve_local_paths(
    paths: Vec<String>,
    port_state: State<MediaServerPort>,
) -> Result<Vec<ResolvedLocalUrls>, String> {
    let port = port_state.0;
    if port == 0 {
        return Err("Local media server unavailable.".to_string());
    }
    let mut out = Vec::with_capacity(paths.len());
    for raw in paths {
        let p = PathBuf::from(raw.trim());
        if !p.is_file() || !is_allowed_audio_ext(&p) {
            continue;
        }
        allow_audio_file(&p);
        let file_str = p.to_string_lossy().to_string();
        let has_cover = lofty::read_from_path(&p)
            .ok()
            .and_then(|t| {
                t.primary_tag()
                    .or_else(|| t.first_tag())
                    .and_then(|tg| tg.pictures().first())
                    .map(|pic| !pic.data().is_empty() && pic.data().len() <= 6_000_000)
            })
            .unwrap_or(false);
        out.push(ResolvedLocalUrls {
            path: file_str.clone(),
            stream_url: make_stream_url(port, &file_str),
            cover_url: if has_cover {
                Some(make_cover_url(port, &file_str))
            } else {
                None
            },
        });
    }
    Ok(out)
}

#[tauri::command]
pub async fn scan_local_music_folder(
    app: AppHandle,
    folder: String,
    port_state: State<'_, MediaServerPort>,
) -> Result<Vec<ScannedLocalTrack>, String> {
    let port = port_state.0;
    if port == 0 {
        return Err("Local media server unavailable.".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || -> Result<Vec<ScannedLocalTrack>, String> {
        let dir = PathBuf::from(folder.trim());
        if !dir.is_dir() {
            return Err("Folder exist nahi karta.".to_string());
        }
        allow_root_dir(&dir);

        let mut tracks: Vec<ScannedLocalTrack> = Vec::new();
        let mut truncated = false;

        for entry in WalkDir::new(&dir)
            .follow_links(false)
            .max_depth(6)
            .into_iter()
            .filter_map(|e| e.ok())
        {
            let path = entry.path();
            if !path.is_file() || !is_allowed_audio_ext(path) {
                continue;
            }
            if tracks.len() >= MAX_SCAN_TRACKS {
                truncated = true;
                break;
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

        if truncated {
            let _ = app.emit(
                "wav-scan-truncated",
                json!({ "limit": MAX_SCAN_TRACKS, "folder": folder.trim() }),
            );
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
        let mut cmd = quiet_command(&bin);
        apply_augmented_path(&mut cmd);
        if let Ok(out) = cmd.arg("--version").output() {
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
    let mut cmd = quiet_command(&bin);
    apply_augmented_path(&mut cmd);
    let ver = cmd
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
    let seq = TEMP_FILE_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp = dir.join(format!("index.json.tmp.{}.{}", std::process::id(), seq));
    let raw = serde_json::to_string_pretty(list).map_err(|e| e.to_string())?;
    {
        let mut f = File::create(&tmp).map_err(|e| e.to_string())?;
        f.write_all(raw.as_bytes()).map_err(|e| e.to_string())?;
        let _ = f.sync_all();
    }
    if let Err(e) = fs::rename(&tmp, &idx) {
        // Fallback for platforms where rename over existing target can fail
        if let Err(e2) = fs::write(&idx, raw.as_bytes()) {
            let _ = fs::remove_file(&tmp);
            return Err(format!("{} (fallback: {})", e, e2));
        }
        let _ = fs::remove_file(&tmp);
    }
    Ok(())
}

fn cleanup_part_files(dir: &Path, safe_id: &str) {
    let prefix = format!("{}.", safe_id);
    if let Ok(rd) = fs::read_dir(dir) {
        for entry in rd.flatten() {
            let p = entry.path();
            let name = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
            if name.starts_with(&prefix) && (name.ends_with(".part") || name.ends_with(".ytdl")) {
                let _ = fs::remove_file(&p);
            }
        }
    }
}

fn run_command_with_timeout(
    cmd: &mut Command,
    timeout: Duration,
) -> Result<std::process::Output, String> {
    let mut child = cmd
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("yt-dlp run failed: {}", e))?;

    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => {
                return child
                    .wait_with_output()
                    .map_err(|e| format!("yt-dlp output failed: {}", e));
            }
            Ok(None) => {
                if start.elapsed() >= timeout {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err("Offline download timed out (180s).".to_string());
                }
                std::thread::sleep(Duration::from_millis(200));
            }
            Err(e) => return Err(format!("yt-dlp wait failed: {}", e)),
        }
    }
}

#[tauri::command]
pub fn list_offline_tracks(
    port_state: State<MediaServerPort>,
) -> Result<Vec<OfflineTrackEntry>, String> {
    let port = port_state.0;
    let dir = offline_cache_dir()?;
    allow_root_dir(&dir);

    let _guard = OFFLINE_INDEX_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut entries = load_offline_index(&dir);
    let before = entries.len();
    entries.retain(|e| PathBuf::from(&e.file_path).is_file());
    if entries.len() != before {
        let _ = save_offline_index(&dir, &entries);
    }
    for e in &mut entries {
        e.stream_url = make_stream_url(port, &e.file_path);
    }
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
    if port == 0 {
        return Err("Local media server unavailable.".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || -> Result<OfflineTrackEntry, String> {
        let dir = offline_cache_dir()?;
        allow_root_dir(&dir);
        let safe_id = sanitize_yt_id(&yt_id);
        if safe_id.is_empty() {
            return Err("Invalid track ID.".to_string());
        }

        // Prevent duplicate concurrent downloads for the exact same track ID
        {
            let lock = INFLIGHT_DOWNLOADS.get_or_init(|| Mutex::new(HashSet::new()));
            let mut set = lock.lock().unwrap_or_else(|e| e.into_inner());
            if !set.insert(safe_id.clone()) {
                return Err("This track is already being cached.".to_string());
            }
        }
        let _dl_guard = DownloadGuard(safe_id.clone());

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

        let mut cmd = quiet_command(&bin);
        apply_augmented_path(&mut cmd);
        cmd.args([
            "-f",
            "bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio",
            "--no-playlist",
            "--no-warnings",
            "-o",
            &out_tmpl,
            &yt_url,
        ]);

        let status = match run_command_with_timeout(&mut cmd, YTDLP_TIMEOUT) {
            Ok(out) => out,
            Err(err) => {
                cleanup_part_files(&dir, &safe_id);
                let _ = app.emit(
                    "wav-offline-status",
                    json!({ "ytId": safe_id, "status": "error", "error": err }),
                );
                return Err(err);
            }
        };

        if !status.status.success() {
            cleanup_part_files(&dir, &safe_id);
            let err = String::from_utf8_lossy(&status.stderr);
            let msg = format!(
                "Offline cache failed: {}",
                err.lines().next().unwrap_or("yt-dlp error")
            );
            let _ = app.emit(
                "wav-offline-status",
                json!({ "ytId": safe_id, "status": "error", "error": msg }),
            );
            return Err(msg);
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

        let audio_path = match found_file {
            Some(p) => p,
            None => {
                let msg = "Downloaded audio file not found.".to_string();
                let _ = app.emit(
                    "wav-offline-status",
                    json!({ "ytId": safe_id, "status": "error", "error": msg }),
                );
                return Err(msg);
            }
        };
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
    let safe_id = sanitize_yt_id(&yt_id);
    if safe_id.is_empty() {
        return Err("Invalid track ID.".to_string());
    }
    let dir = offline_cache_dir()?;
    let _guard = OFFLINE_INDEX_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut index = load_offline_index(&dir);
    for e in index.iter().filter(|e| e.yt_id == safe_id) {
        let _ = fs::remove_file(&e.file_path);
    }
    index.retain(|e| e.yt_id != safe_id);
    save_offline_index(&dir, &index)?;
    Ok(())
}

#[tauri::command]
pub async fn inspect_audio_files(
    app: AppHandle,
    paths: Vec<String>,
    port_state: State<'_, MediaServerPort>,
) -> Result<Vec<ScannedLocalTrack>, String> {
    let port = port_state.0;
    if port == 0 {
        return Err("Local media server unavailable.".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || -> Result<Vec<ScannedLocalTrack>, String> {
        let mut candidates: Vec<PathBuf> = Vec::new();
        let mut truncated = false;
        for raw in paths {
            let p = PathBuf::from(raw.trim());
            if p.is_file() && is_allowed_audio_ext(&p) {
                if candidates.len() >= MAX_INSPECT_TRACKS {
                    truncated = true;
                    break;
                }
                allow_audio_file(&p);
                candidates.push(p);
            } else if p.is_dir() {
                allow_root_dir(&p);
                for entry in WalkDir::new(&p)
                    .follow_links(false)
                    .max_depth(4)
                    .into_iter()
                    .filter_map(|e| e.ok())
                {
                    let ep = entry.path();
                    if !ep.is_file() || !is_allowed_audio_ext(ep) {
                        continue;
                    }
                    if candidates.len() >= MAX_INSPECT_TRACKS {
                        truncated = true;
                        break;
                    }
                    candidates.push(ep.to_path_buf());
                }
            }
            if truncated {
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

        if truncated {
            let _ = app.emit(
                "wav-scan-truncated",
                json!({ "limit": MAX_INSPECT_TRACKS, "folder": "Dropped files" }),
            );
        }

        Ok(tracks)
    })
    .await
    .map_err(|e| format!("Inspect task error: {}", e))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_range_parsing() {
        assert!(matches!(
            parse_range_header("bytes=0-99", 1000),
            ParsedRange::Partial { start: 0, end: 99 }
        ));
        assert!(matches!(
            parse_range_header("bytes=500-", 1000),
            ParsedRange::Partial {
                start: 500,
                end: 999
            }
        ));
        assert!(matches!(
            parse_range_header("bytes=-200", 1000),
            ParsedRange::Partial {
                start: 800,
                end: 999
            }
        ));
        assert!(matches!(
            parse_range_header("bytes=1000-1200", 1000),
            ParsedRange::Unsatisfiable
        ));
        assert!(matches!(
            parse_range_header("bytes=500-400", 1000),
            ParsedRange::Unsatisfiable
        ));
        assert!(matches!(
            parse_range_header("bytes=-0", 1000),
            ParsedRange::Unsatisfiable
        ));
        assert!(matches!(
            parse_range_header("bytes=0-1", 0),
            ParsedRange::Unsatisfiable
        ));
    }

    #[test]
    fn test_query_and_token_helpers() {
        assert_eq!(query_param_value("/media?p=abc&t=xyz", "p"), Some("abc"));
        assert_eq!(query_param_value("/media?p=abc&t=xyz", "t"), Some("xyz"));
        assert_eq!(query_param_value("/media?xp=abc", "p"), None);
        assert!(constant_time_eq("secret123", "secret123"));
        assert!(!constant_time_eq("secret123", "secret124"));
        assert!(!constant_time_eq("short", "longer"));
    }

    #[test]
    fn test_sanitize_and_exts() {
        assert_eq!(sanitize_yt_id("../abc_123-X"), "abc_123-X");
        assert!(is_allowed_audio_ext(Path::new("/tmp/song.FLAC")));
        assert!(!is_allowed_audio_ext(Path::new("/etc/passwd")));
    }

    #[test]
    fn test_atomic_offline_index_roundtrip() {
        let dir = std::env::temp_dir().join(format!("wav_test_idx_{}", std::process::id()));
        let _ = fs::create_dir_all(&dir);
        let sample = vec![OfflineTrackEntry {
            yt_id: "dQw4w9WgXcQ".into(),
            title: "Test".into(),
            artist: "Artist".into(),
            album: "Album".into(),
            duration_text: "3:33".into(),
            thumbnail: None,
            file_path: "/tmp/test.m4a".into(),
            stream_url: "http://127.0.0.1:1/media".into(),
            size_mb: 1.5,
            cached_at: 42,
        }];
        save_offline_index(&dir, &sample).unwrap();
        let loaded = load_offline_index(&dir);
        assert_eq!(loaded.len(), 1);
        assert_eq!(loaded[0].yt_id, "dQw4w9WgXcQ");
        let _ = fs::remove_dir_all(&dir);
    }
}
