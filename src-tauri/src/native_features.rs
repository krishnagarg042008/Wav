#![cfg_attr(target_os = "macos", allow(dead_code, unused_imports))]
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use souvlaki::{
    MediaControlEvent, MediaControls, MediaMetadata, MediaPlayback, MediaPosition, PlatformConfig,
};
use std::cell::RefCell;
use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
#[cfg(not(target_os = "macos"))]
use tauri::tray::{MouseButton, MouseButtonState, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, State, Wry};

// =========================================================
// 1. OS MEDIA KEYS & AIRPODS (souvlaki — main-thread safe)
// =========================================================

thread_local! {
    static MEDIA_CONTROLS: RefCell<Option<MediaControls>> = const { RefCell::new(None) };
    static LAST_META_KEY: RefCell<String> = const { RefCell::new(String::new()) };
    static LAST_PLAY_STATE: RefCell<(String, bool, f64)> = const { RefCell::new((String::new(), false, -10.0)) };
}

pub fn init_media_controls(app: &tauri::App) {
    // WAV_MACOS_NATIVE_MEDIA_DEDUPE: macOS uses WKWebView MediaSession directly to avoid duplicate Control Center cards
    #[cfg(target_os = "macos")]
    {
        let _ = app;
    }
    #[cfg(not(target_os = "macos"))]
    {
    #[cfg(target_os = "windows")]
    let hwnd = app
        .get_webview_window("main")
        .and_then(|w| w.hwnd().ok())
        .map(|h| h.0 as *mut std::ffi::c_void);
    #[cfg(not(target_os = "windows"))]
    let hwnd = None;

    let config = PlatformConfig {
        dbus_name: "com.wav.music",
        display_name: "Wav",
        hwnd,
    };

    if let Ok(mut controls) = MediaControls::new(config) {
        let handle = app.handle().clone();
        let _ = controls.attach(move |event: MediaControlEvent| match event {
            MediaControlEvent::Play => {
                let _ = handle.emit("dhwave-control", "play");
            }
            MediaControlEvent::Pause | MediaControlEvent::Stop => {
                let _ = handle.emit("dhwave-control", "pause");
            }
            MediaControlEvent::Toggle => {
                let _ = handle.emit("dhwave-control", "toggle");
            }
            MediaControlEvent::Next => {
                let _ = handle.emit("dhwave-control", "next");
            }
            MediaControlEvent::Previous => {
                let _ = handle.emit("dhwave-control", "prev");
            }
            MediaControlEvent::SetPosition(pos) => {
                let _ = handle.emit("wav-media-seek", pos.0.as_secs_f64());
            }
            _ => {}
        });

        MEDIA_CONTROLS.with(|cell| {
            *cell.borrow_mut() = Some(controls);
        });
    }
    }
}

// =========================================================
// 2. MENU BAR / SYSTEM TRAY (deduped updates)
// =========================================================

pub struct TrayMenuState {
    pub now_playing: MenuItem<Wry>,
    pub play_pause: MenuItem<Wry>,
    last_label: Mutex<String>,
    last_playing: Mutex<Option<bool>>,
}

pub fn init_system_tray(app: &tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let now_playing = MenuItem::with_id(app, "now_playing", "Wav — Idle", false, None::<&str>)?;
    let sep1 = PredefinedMenuItem::separator(app)?;
    let play_pause = MenuItem::with_id(app, "play_pause", "Play / Pause", true, None::<&str>)?;
    let next = MenuItem::with_id(app, "next", "Next Track", true, None::<&str>)?;
    let prev = MenuItem::with_id(app, "prev", "Previous Track", true, None::<&str>)?;
    let sep2 = PredefinedMenuItem::separator(app)?;
    let show_hide = MenuItem::with_id(app, "show_hide", "Show / Hide Wav", true, None::<&str>)?;
    let sep3 = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Wav", true, None::<&str>)?;

    let menu = Menu::with_items(
        app,
        &[
            &now_playing,
            &sep1,
            &play_pause,
            &next,
            &prev,
            &sep2,
            &show_hide,
            &sep3,
            &quit,
        ],
    )?;

    app.manage(TrayMenuState {
        now_playing,
        play_pause,
        last_label: Mutex::new("Wav — Idle".to_string()),
        last_playing: Mutex::new(None),
    });

    let mut builder = TrayIconBuilder::with_id("wav-tray")
        .menu(&menu)
        .tooltip("Wav — Music Player")
        .on_menu_event(|app, event| match event.id.as_ref() {
            "play_pause" => {
                let _ = app.emit("dhwave-control", "toggle");
            }
            "next" => {
                let _ = app.emit("dhwave-control", "next");
            }
            "prev" => {
                let _ = app.emit("dhwave-control", "prev");
            }
            "show_hide" => {
                if let Some(win) = app.get_webview_window("main") {
                    if win.is_visible().unwrap_or(false) {
                        let _ = win.hide();
                    } else {
                        let _ = win.unminimize();
                        let _ = win.show();
                        let _ = win.set_focus();
                    }
                }
            }
            "quit" => {
                if let Some(w) = app.get_webview_window("yt-engine") {
                    let _ = w.destroy();
                }
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            #[cfg(not(target_os = "macos"))]
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let app = tray.app_handle();
                if let Some(win) = app.get_webview_window("main") {
                    if win.is_visible().unwrap_or(false) {
                        let _ = win.hide();
                    } else {
                        let _ = win.unminimize();
                        let _ = win.show();
                        let _ = win.set_focus();
                    }
                }
            }
            #[cfg(target_os = "macos")]
            let _ = (tray, event);
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    let _ = builder.build(app)?;
    Ok(())
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct MediaSyncPayload {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub cover_url: Option<String>,
    pub duration: f64,
    pub position: f64,
    pub is_playing: bool,
}

#[tauri::command]
pub fn update_os_media(
    app: AppHandle,
    tray_state: State<TrayMenuState>,
    payload: MediaSyncPayload,
) {
    let label = if payload.title.trim().is_empty() {
        "Wav — Idle".to_string()
    } else if payload.artist.trim().is_empty() {
        payload.title.clone()
    } else {
        let raw = format!("{} — {}", payload.title, payload.artist);
        if raw.chars().count() > 46 {
            format!("{}...", raw.chars().take(43).collect::<String>())
        } else {
            raw
        }
    };

    if let Ok(mut prev) = tray_state.last_label.lock() {
        if *prev != label {
            *prev = label.clone();
            let _ = tray_state.now_playing.set_text(&label);
            if let Some(tray) = app.tray_by_id("wav-tray") {
                let _ = tray.set_tooltip(Some(format!("Wav · {}", label)));
            }
        }
    }

    if let Ok(mut prev_p) = tray_state.last_playing.lock() {
        if *prev_p != Some(payload.is_playing) {
            *prev_p = Some(payload.is_playing);
            let _ = tray_state
                .play_pause
                .set_text(if payload.is_playing { "Pause" } else { "Play" });
        }
    }

    #[cfg(target_os = "macos")]
    {
        if let Some(win) = app.get_webview_window("yt-engine") {
            let cover = payload
                .cover_url
                .as_deref()
                .filter(|u| u.starts_with("http://") || u.starts_with("https://"))
                .unwrap_or("");
            let msg = serde_json::json!({
                "cmd": "meta",
                "title": payload.title,
                "artist": payload.artist,
                "album": payload.album,
                "coverUrl": cover,
                "duration": payload.duration,
                "position": payload.position,
                "isPlaying": payload.is_playing,
            });
            let js = format!("window.__dhwaveCmd && window.__dhwaveCmd({});", msg);
            let _ = win.eval(&js);
        }
    }

    #[cfg(not(target_os = "macos"))]
    {
    let _ = app.run_on_main_thread(move || {
        MEDIA_CONTROLS.with(|cell| {
            if let Some(controls) = cell.borrow_mut().as_mut() {
                let dur = if payload.duration > 1.0 && payload.duration.is_finite() {
                    Some(Duration::from_secs_f64(payload.duration))
                } else {
                    None
                };
                let cover = payload
                    .cover_url
                    .as_deref()
                    .filter(|u| u.starts_with("http://") || u.starts_with("https://"));

                let meta_key = format!(
                    "{}|{}|{}|{}|{}",
                    payload.title,
                    payload.artist,
                    payload.album,
                    cover.unwrap_or(""),
                    payload.duration.round() as i64
                );

                let should_update_meta = LAST_META_KEY.with(|k| {
                    let mut guard = k.borrow_mut();
                    if *guard != meta_key {
                        *guard = meta_key.clone();
                        true
                    } else {
                        false
                    }
                });

                if should_update_meta {
                    let _ = controls.set_metadata(MediaMetadata {
                        title: if payload.title.is_empty() {
                            None
                        } else {
                            Some(payload.title.as_str())
                        },
                        artist: if payload.artist.is_empty() {
                            None
                        } else {
                            Some(payload.artist.as_str())
                        },
                        album: if payload.album.is_empty() {
                            None
                        } else {
                            Some(payload.album.as_str())
                        },
                        cover_url: cover,
                        duration: dur,
                    });
                }

                let should_update_pb = LAST_PLAY_STATE.with(|s| {
                    let mut guard = s.borrow_mut();
                    let pb_key = format!("{}|{}|{}", payload.title, payload.artist, payload.duration.round() as i64);
                    let changed = guard.0 != pb_key
                        || guard.1 != payload.is_playing
                        || (payload.position - guard.2).abs() >= 3.5;
                    if changed {
                        *guard = (pb_key, payload.is_playing, payload.position);
                    }
                    changed
                });

                if should_update_pb {
                    let pos = if payload.position >= 0.0 && payload.position.is_finite() {
                        Some(MediaPosition(Duration::from_secs_f64(payload.position)))
                    } else {
                        None
                    };

                    let playback = if payload.title.is_empty() {
                        MediaPlayback::Stopped
                    } else if payload.is_playing {
                        MediaPlayback::Playing { progress: pos }
                    } else {
                        MediaPlayback::Paused { progress: pos }
                    };

                    let _ = controls.set_playback(playback);
                }
            }
        });
    });
    }
}

// =========================================================
// 3. PURE-RUST DISCORD RICH PRESENCE (with reconnect backoff)
// =========================================================

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct DiscordRpcPayload {
    pub client_id: String,
    pub enabled: bool,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub cover_url: Option<String>,
    pub duration: f64,
    pub position: f64,
    pub is_playing: bool,
}

enum DiscordCmd {
    Update(DiscordRpcPayload),
    Clear,
}

struct DiscordQueue {
    pending: Mutex<Option<DiscordCmd>>,
    cvar: Condvar,
}

pub struct DiscordRpcState {
    queue: Arc<DiscordQueue>,
}

#[cfg(unix)]
type IpcStream = std::os::unix::net::UnixStream;
#[cfg(windows)]
type IpcStream = std::fs::File;

fn open_discord_ipc() -> Option<IpcStream> {
    #[cfg(unix)]
    {
        let mut dirs: Vec<PathBuf> = Vec::new();
        for key in ["XDG_RUNTIME_DIR", "TMPDIR", "TMP", "TEMP"] {
            if let Ok(v) = std::env::var(key) {
                if !v.trim().is_empty() {
                    dirs.push(PathBuf::from(v));
                }
            }
        }
        dirs.push(PathBuf::from("/tmp"));

        for dir in dirs {
            for i in 0..10 {
                let p = dir.join(format!("discord-ipc-{}", i));
                if let Ok(stream) = std::os::unix::net::UnixStream::connect(&p) {
                    let _ = stream.set_read_timeout(Some(Duration::from_millis(600)));
                    let _ = stream.set_write_timeout(Some(Duration::from_millis(600)));
                    return Some(stream);
                }
            }
        }
        None
    }
    #[cfg(windows)]
    {
        for i in 0..10 {
            let path = format!(r"\\.\pipe\discord-ipc-{}", i);
            if let Ok(file) = std::fs::OpenOptions::new()
                .read(true)
                .write(true)
                .open(&path)
            {
                return Some(file);
            }
        }
        None
    }
}

fn write_ipc_frame<W: Write>(stream: &mut W, opcode: u32, payload: &Value) -> std::io::Result<()> {
    let data = serde_json::to_vec(payload).unwrap_or_default();
    let mut header = [0u8; 8];
    header[0..4].copy_from_slice(&opcode.to_le_bytes());
    header[4..8].copy_from_slice(&(data.len() as u32).to_le_bytes());
    stream.write_all(&header)?;
    stream.write_all(&data)?;
    stream.flush()
}

fn read_ipc_frame<R: Read>(stream: &mut R) -> std::io::Result<Vec<u8>> {
    let mut header = [0u8; 8];
    stream.read_exact(&mut header)?;
    let len = u32::from_le_bytes([header[4], header[5], header[6], header[7]]) as usize;
    if len > 131_072 {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "Discord IPC frame too large",
        ));
    }
    let mut body = vec![0u8; len];
    stream.read_exact(&mut body)?;
    Ok(body)
}

fn connect_discord(client_id: &str) -> Option<IpcStream> {
    let mut stream = open_discord_ipc()?;
    let handshake = json!({
        "v": 1,
        "client_id": client_id
    });
    write_ipc_frame(&mut stream, 0, &handshake).ok()?;
    let _ = read_ipc_frame(&mut stream).ok()?;
    Some(stream)
}

pub fn create_discord_rpc_state() -> DiscordRpcState {
    let queue = Arc::new(DiscordQueue {
        pending: Mutex::new(None),
        cvar: Condvar::new(),
    });
    let worker_queue = Arc::clone(&queue);

    std::thread::spawn(move || {
        let mut conn: Option<IpcStream> = None;
        let mut active_client_id = String::new();
        let mut last_fail: Option<Instant> = None;
        let mut failed_cid = String::new();
        let mut nonce: u64 = 1;

        loop {
            let cmd = {
                let mut guard = match worker_queue.pending.lock() {
                    Ok(g) => g,
                    Err(e) => e.into_inner(),
                };
                while guard.is_none() {
                    guard = match worker_queue.cvar.wait(guard) {
                        Ok(g) => g,
                        Err(e) => e.into_inner(),
                    };
                }
                guard.take()
            };

            let Some(cmd) = cmd else { continue };
            match cmd {
                DiscordCmd::Clear => {
                    if let Some(ref mut stream) = conn {
                        nonce += 1;
                        let frame = json!({
                            "cmd": "SET_ACTIVITY",
                            "args": {
                                "pid": std::process::id(),
                                "activity": Value::Null
                            },
                            "nonce": format!("wav-{}", nonce)
                        });
                        if write_ipc_frame(stream, 1, &frame).is_err()
                            || read_ipc_frame(stream).is_err()
                        {
                            conn = None;
                        }
                    }
                }
                DiscordCmd::Update(p) => {
                    let cid = p.client_id.trim().to_string();
                    if !p.enabled || cid.is_empty() || p.title.trim().is_empty() {
                        if let Some(ref mut stream) = conn {
                            nonce += 1;
                            let frame = json!({
                                "cmd": "SET_ACTIVITY",
                                "args": {
                                    "pid": std::process::id(),
                                    "activity": Value::Null
                                },
                                "nonce": format!("wav-{}", nonce)
                            });
                            if write_ipc_frame(stream, 1, &frame).is_err()
                                || read_ipc_frame(stream).is_err()
                            {
                                conn = None;
                            }
                        }
                        continue;
                    }

                    if conn.is_none() || active_client_id != cid {
                        if failed_cid == cid {
                            if let Some(ts) = last_fail {
                                if ts.elapsed() < Duration::from_secs(30) {
                                    continue;
                                }
                            }
                        }
                        conn = connect_discord(&cid);
                        active_client_id = cid.clone();
                        if conn.is_none() {
                            failed_cid = cid;
                            last_fail = Some(Instant::now());
                            continue;
                        } else {
                            failed_cid.clear();
                            last_fail = None;
                        }
                    }

                    if let Some(ref mut stream) = conn {
                        let now_ms = SystemTime::now()
                            .duration_since(UNIX_EPOCH)
                            .map(|d| d.as_millis() as i64)
                            .unwrap_or(0);

                        let mut activity = json!({
                            "type": 2,
                            "details": p.title.chars().take(120).collect::<String>(),
                            "state": if p.artist.trim().is_empty() {
                                "Listening on Wav".to_string()
                            } else {
                                format!("by {}", p.artist.chars().take(115).collect::<String>())
                            }
                        });

                        if p.is_playing
                            && p.duration.is_finite()
                            && p.position.is_finite()
                            && p.duration > 1.0
                            && p.position >= 0.0
                        {
                            let start_ms = now_ms - (p.position * 1000.0) as i64;
                            let end_ms = start_ms + (p.duration * 1000.0) as i64;
                            activity["timestamps"] = json!({
                                "start": start_ms,
                                "end": end_ms
                            });
                        }

                        if let Some(ref url) = p.cover_url {
                            if url.starts_with("http://") || url.starts_with("https://") {
                                activity["assets"] = json!({
                                    "large_image": url,
                                    "large_text": if p.album.trim().is_empty() {
                                        "Wav Desktop Player".to_string()
                                    } else {
                                        p.album.chars().take(120).collect::<String>()
                                    }
                                });
                            }
                        }

                        nonce += 1;
                        let frame = json!({
                            "cmd": "SET_ACTIVITY",
                            "args": {
                                "pid": std::process::id(),
                                "activity": activity
                            },
                            "nonce": format!("wav-{}", nonce)
                        });

                        if write_ipc_frame(stream, 1, &frame).is_err()
                            || read_ipc_frame(stream).is_err()
                        {
                            conn = None;
                            failed_cid = cid;
                            last_fail = Some(Instant::now());
                        }
                    }
                }
            }
        }
    });

    DiscordRpcState { queue }
}

#[tauri::command]
pub fn update_discord_rpc(state: State<DiscordRpcState>, payload: DiscordRpcPayload) {
    if let Ok(mut pending) = state.queue.pending.lock() {
        *pending = Some(DiscordCmd::Update(payload));
        state.queue.cvar.notify_one();
    }
}

#[tauri::command]
pub fn clear_discord_rpc(state: State<DiscordRpcState>) {
    if let Ok(mut pending) = state.queue.pending.lock() {
        *pending = Some(DiscordCmd::Clear);
        state.queue.cvar.notify_one();
    }
}

// =========================================================
// 4. NATIVE IN-APP AUTO-UPDATER (verified + streaming + atomic swap)
// =========================================================

const MAX_UPDATE_BYTES: u64 = 250 * 1024 * 1024;

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct UpdateInfo {
    pub current_version: String,
    pub latest_version: String,
    pub has_update: bool,
    pub release_notes: String,
    pub download_url: Option<String>,
    pub sha256: Option<String>,
    pub release_page_url: String,
}

#[derive(Debug, PartialEq, Eq)]
struct ParsedSemver {
    major: u64,
    minor: u64,
    patch: u64,
    is_stable: bool,
    prerelease: Vec<String>,
}

fn parse_semver(v: &str) -> ParsedSemver {
    let clean = v.trim().trim_start_matches('v').trim_start_matches('V');
    let no_build = clean.split('+').next().unwrap_or(clean);
    let (core, pre_opt) = match no_build.split_once('-') {
        Some((c, p)) => (c, Some(p)),
        None => (no_build, None),
    };
    let mut parts = core.split('.');
    let major = parts.next().and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
    let minor = parts.next().and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
    let patch = parts.next().and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
    let prerelease = pre_opt
        .map(|p| p.split('.').map(|s| s.to_string()).collect())
        .unwrap_or_default();
    ParsedSemver {
        major,
        minor,
        patch,
        is_stable: pre_opt.is_none(),
        prerelease,
    }
}

fn is_newer_version(latest: &str, current: &str) -> bool {
    let l = parse_semver(latest);
    let c = parse_semver(current);
    let l_core = (l.major, l.minor, l.patch);
    let c_core = (c.major, c.minor, c.patch);
    if l_core != c_core {
        return l_core > c_core;
    }
    if l.is_stable != c.is_stable {
        return l.is_stable;
    }
    for (a, b) in l.prerelease.iter().zip(c.prerelease.iter()) {
        if a == b {
            continue;
        }
        return match (a.parse::<u64>(), b.parse::<u64>()) {
            (Ok(an), Ok(bn)) => an > bn,
            _ => a > b,
        };
    }
    l.prerelease.len() > c.prerelease.len()
}

fn is_allowed_update_url(raw: &str) -> bool {
    let parsed = match tauri::Url::parse(raw.trim()) {
        Ok(u) => u,
        Err(_) => return false,
    };
    if parsed.scheme() != "https" {
        return false;
    }
    let host = parsed.host_str().unwrap_or("").to_lowercase();
    host == "github.com"
        || host.ends_with(".github.com")
        || host.ends_with(".githubusercontent.com")
}

// Compact pure-Rust FIPS 180-4 SHA-256 (avoids extra crate dependency)
struct Sha256 {
    state: [u32; 8],
    buf: [u8; 64],
    buf_len: usize,
    total_len: u64,
}

impl Sha256 {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4,
        0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe,
        0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f,
        0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
        0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc,
        0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
        0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116,
        0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
        0xc67178f2,
    ];

    fn new() -> Self {
        Self {
            state: [
                0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c,
                0x1f83d9ab, 0x5be0cd19,
            ],
            buf: [0u8; 64],
            buf_len: 0,
            total_len: 0,
        }
    }

    fn compress(state: &mut [u32; 8], block: &[u8; 64]) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            let j = i * 4;
            w[i] = u32::from_be_bytes([block[j], block[j + 1], block[j + 2], block[j + 3]]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut h] = *state;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = h
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(Self::K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);

            h = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }
        state[0] = state[0].wrapping_add(a);
        state[1] = state[1].wrapping_add(b);
        state[2] = state[2].wrapping_add(c);
        state[3] = state[3].wrapping_add(d);
        state[4] = state[4].wrapping_add(e);
        state[5] = state[5].wrapping_add(f);
        state[6] = state[6].wrapping_add(g);
        state[7] = state[7].wrapping_add(h);
    }

    fn update(&mut self, mut data: &[u8]) {
        self.total_len = self.total_len.wrapping_add(data.len() as u64);
        while !data.is_empty() {
            let take = (64 - self.buf_len).min(data.len());
            self.buf[self.buf_len..self.buf_len + take].copy_from_slice(&data[..take]);
            self.buf_len += take;
            data = &data[take..];
            if self.buf_len == 64 {
                Self::compress(&mut self.state, &self.buf);
                self.buf_len = 0;
            }
        }
    }

    fn finalize_hex(mut self) -> String {
        let bit_len = self.total_len.wrapping_mul(8);
        self.buf[self.buf_len] = 0x80;
        self.buf_len += 1;
        if self.buf_len > 56 {
            for b in &mut self.buf[self.buf_len..64] {
                *b = 0;
            }
            Self::compress(&mut self.state, &self.buf);
            self.buf_len = 0;
        }
        for b in &mut self.buf[self.buf_len..56] {
            *b = 0;
        }
        self.buf[56..64].copy_from_slice(&bit_len.to_be_bytes());
        Self::compress(&mut self.state, &self.buf);
        let mut out = String::with_capacity(64);
        for word in self.state {
            out.push_str(&format!("{:08x}", word));
        }
        out
    }
}

struct TempDirGuard(PathBuf);
impl Drop for TempDirGuard {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn create_unique_update_dir() -> Result<PathBuf, String> {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let dir = std::env::temp_dir().join(format!("wav-update-{}-{}", std::process::id(), nanos));
    std::fs::create_dir_all(&dir).map_err(|e| format!("Temp dir error: {}", e))?;
    Ok(dir)
}

#[tauri::command]
pub async fn check_for_update() -> Result<UpdateInfo, String> {
    let current = env!("CARGO_PKG_VERSION").to_string();
    let client = crate::shared_http_client();

    let repos = ["krishnagarg042008/wav", "krishnagarg042008/dhwave"];

    let mut release: Option<Value> = None;
    for repo in repos {
        let url = format!("https://api.github.com/repos/{}/releases/latest", repo);
        if let Ok(res) = client
            .get(&url)
            .header("User-Agent", "Wav-Updater/1.1.3")
            .header("Accept", "application/vnd.github+json")
            .send()
            .await
        {
            if res.status().is_success() {
                if let Ok(v) = res.json::<Value>().await {
                    release = Some(v);
                    break;
                }
            }
        }
    }

    let rel = release.ok_or_else(|| "Latest release check nahi ho paya.".to_string())?;
    let tag = rel
        .get("tag_name")
        .and_then(|v| v.as_str())
        .unwrap_or(&current);
    let latest_clean = tag.trim_start_matches('v').trim_start_matches('V').to_string();
    let has_update = is_newer_version(&latest_clean, &current);
    let release_notes = rel
        .get("body")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let release_page_url = rel
        .get("html_url")
        .and_then(|v| v.as_str())
        .unwrap_or("https://github.com/krishnagarg042008/wav/releases/latest")
        .to_string();

    let mut download_url: Option<String> = None;
    let mut sha256: Option<String> = None;
    if let Some(assets) = rel.get("assets").and_then(|v| v.as_array()) {
        for asset in assets {
            let name = asset
                .get("name")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_lowercase();
            let dl = asset
                .get("browser_download_url")
                .and_then(|v| v.as_str())
                .filter(|u| is_allowed_update_url(u))
                .map(|s| s.to_string());
            let digest = asset
                .get("digest")
                .and_then(|v| v.as_str())
                .and_then(|d| d.strip_prefix("sha256:"))
                .map(|s| s.trim().to_lowercase())
                .filter(|s| s.len() == 64 && s.chars().all(|c| c.is_ascii_hexdigit()));

            #[cfg(target_os = "macos")]
            if name.ends_with(".dmg") {
                download_url = dl;
                sha256 = digest;
                break;
            }
            #[cfg(target_os = "windows")]
            if name.ends_with("-setup.exe") || name.ends_with(".exe") {
                download_url = dl;
                sha256 = digest;
                break;
            }
            #[cfg(not(any(target_os = "macos", target_os = "windows")))]
            let _ = (name, dl, digest);
        }
    }

    Ok(UpdateInfo {
        current_version: current,
        latest_version: latest_clean,
        has_update,
        release_notes,
        download_url,
        sha256,
        release_page_url,
    })
}

#[tauri::command]
pub async fn install_app_update(
    app: AppHandle,
    download_url: String,
    expected_sha256: Option<String>,
) -> Result<String, String> {
    if !is_allowed_update_url(&download_url) {
        return Err("Blocked untrusted update URL.".to_string());
    }

    let _ = app.emit(
        "wav-update-progress",
        json!({ "status": "Downloading update...", "percent": 10 }),
    );

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(180))
        .build()
        .map_err(|e| e.to_string())?;

    let mut res = client
        .get(&download_url)
        .header("User-Agent", "Wav-Updater/1.1.3")
        .send()
        .await
        .map_err(|e| format!("Download failed: {}", e))?;

    if !res.status().is_success() {
        return Err(format!("Download HTTP {}", res.status()));
    }
    if res.content_length().unwrap_or(0) > MAX_UPDATE_BYTES {
        return Err("Update package exceeds max allowed size.".to_string());
    }

    let work_dir = create_unique_update_dir()?;
    #[cfg(target_os = "macos")]
    let pkg_path = work_dir.join("Wav-update.dmg");
    #[cfg(target_os = "windows")]
    let pkg_path = work_dir.join("Wav-update-setup.exe");
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let pkg_path = work_dir.join("Wav-update.bin");

    let mut file = std::fs::File::create(&pkg_path)
        .map_err(|e| {
            let _ = std::fs::remove_dir_all(&work_dir);
            format!("Create temp update file failed: {}", e)
        })?;
    let mut hasher = Sha256::new();
    let mut downloaded: u64 = 0;

    while let Some(chunk) = res.chunk().await.map_err(|e| {
        let _ = std::fs::remove_dir_all(&work_dir);
        format!("Failed reading update file: {}", e)
    })? {
        downloaded = downloaded.saturating_add(chunk.len() as u64);
        if downloaded > MAX_UPDATE_BYTES {
            let _ = std::fs::remove_dir_all(&work_dir);
            return Err("Update package exceeds max allowed size.".to_string());
        }
        hasher.update(&chunk);
        file.write_all(&chunk).map_err(|e| {
            let _ = std::fs::remove_dir_all(&work_dir);
            format!("Write update failed: {}", e)
        })?;
    }
    let _ = file.flush();
    drop(file);

    if let Some(ref expected) = expected_sha256 {
        let exp = expected.trim().to_lowercase();
        let actual = hasher.finalize_hex();
        if exp.len() == 64 && actual != exp {
            let _ = std::fs::remove_dir_all(&work_dir);
            return Err("Update checksum mismatch — aborted for safety.".to_string());
        }
    }

    let _ = app.emit(
        "wav-update-progress",
        json!({ "status": "Installing update...", "percent": 75 }),
    );

    #[cfg(target_os = "macos")]
    {
        let app_clone = app.clone();
        tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
            let _cleanup = TempDirGuard(work_dir.clone());
            let mnt_path = work_dir.join("mnt");
            std::fs::create_dir_all(&mnt_path).map_err(|e| format!("Mount dir error: {}", e))?;

            let attach = std::process::Command::new("hdiutil")
                .args([
                    "attach",
                    pkg_path.to_string_lossy().as_ref(),
                    "-nobrowse",
                    "-quiet",
                    "-mountpoint",
                    mnt_path.to_string_lossy().as_ref(),
                ])
                .status()
                .map_err(|e| format!("hdiutil attach failed: {}", e))?;

            if !attach.success() {
                return Err("Could not mount update DMG.".to_string());
            }

            let detach_dmg = || {
                let _ = std::process::Command::new("hdiutil")
                    .args(["detach", mnt_path.to_string_lossy().as_ref(), "-quiet"])
                    .status();
            };

            let mut app_bundle: Option<PathBuf> = None;
            if let Ok(entries) = std::fs::read_dir(&mnt_path) {
                for entry in entries.flatten() {
                    let p = entry.path();
                    if p.extension().and_then(|e| e.to_str()) == Some("app") {
                        app_bundle = Some(p);
                        break;
                    }
                }
            }

            let src_app = match app_bundle {
                Some(p) => p,
                None => {
                    detach_dmg();
                    return Err("No .app found inside update DMG.".to_string());
                }
            };

            let target_app = PathBuf::from("/Applications/Wav.app");
            let staging_app = PathBuf::from("/Applications/Wav.app.new");
            let backup_app = PathBuf::from("/Applications/Wav.app.bak");

            let _ = std::fs::remove_dir_all(&staging_app);
            let _ = std::fs::remove_dir_all(&backup_app);

            let cp = std::process::Command::new("cp")
                .args([
                    "-R",
                    src_app.to_string_lossy().as_ref(),
                    staging_app.to_string_lossy().as_ref(),
                ])
                .status()
                .map_err(|e| {
                    detach_dmg();
                    format!("Install copy failed: {}", e)
                })?;

            detach_dmg();

            if !cp.success() || !staging_app.is_dir() {
                let _ = std::fs::remove_dir_all(&staging_app);
                return Err("Could not copy Wav.app into /Applications.".to_string());
            }

            // Clear quarantine attribute before swapping in
            let _ = std::process::Command::new("xattr")
                .args(["-cr", staging_app.to_string_lossy().as_ref()])
                .status();

            let had_old = target_app.exists();
            if had_old {
                if let Err(e) = std::fs::rename(&target_app, &backup_app) {
                    let _ = std::fs::remove_dir_all(&staging_app);
                    return Err(format!("Could not prepare update swap: {}", e));
                }
            }

            if let Err(e) = std::fs::rename(&staging_app, &target_app) {
                if had_old {
                    let _ = std::fs::rename(&backup_app, &target_app);
                }
                let _ = std::fs::remove_dir_all(&staging_app);
                return Err(format!("Could not finalize update swap: {}", e));
            }

            if had_old {
                let _ = std::fs::remove_dir_all(&backup_app);
            }

            let _ = app_clone.emit(
                "wav-update-progress",
                json!({ "status": "Relaunching Wav...", "percent": 100 }),
            );

            std::process::Command::new("open")
                .args(["-n", "/Applications/Wav.app"])
                .spawn()
                .map_err(|e| format!("Updated, but relaunch failed: {}", e))?;

            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(700));
                app_clone.exit(0);
            });

            Ok("Updated and relaunching Wav!".to_string())
        })
        .await
        .map_err(|e| format!("Update task error: {}", e))?
    }

    #[cfg(target_os = "windows")]
    {
        let app_clone = app.clone();
        tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
            let _ = app_clone.emit(
                "wav-update-progress",
                json!({ "status": "Launching installer...", "percent": 100 }),
            );

            std::process::Command::new(&pkg_path)
                .spawn()
                .map_err(|e| format!("Could not start installer: {}", e))?;

            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(700));
                app_clone.exit(0);
            });

            Ok("Installer launched!".to_string())
        })
        .await
        .map_err(|e| format!("Update task error: {}", e))?
    }

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = std::fs::remove_dir_all(&work_dir);
        Err("Auto-install is supported on macOS and Windows.".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_semver_ordering() {
        assert!(is_newer_version("1.2.0", "1.1.2"));
        assert!(is_newer_version("v1.2.0", "1.2.0-beta.1"));
        assert!(is_newer_version("1.2.0-beta.2", "1.2.0-beta.1"));
        assert!(!is_newer_version("1.2.0-beta.1", "1.2.0"));
        assert!(!is_newer_version("1.1.2", "1.1.2"));
    }

    #[test]
    fn test_allowed_update_urls() {
        assert!(is_allowed_update_url(
            "https://github.com/krishnagarg042008/wav/releases/download/v1.2.0/Wav.dmg"
        ));
        assert!(is_allowed_update_url(
            "https://objects.githubusercontent.com/some/asset.dmg"
        ));
        assert!(!is_allowed_update_url("http://github.com/foo.dmg"));
        assert!(!is_allowed_update_url("https://evil.example.com/Wav.dmg"));
        assert!(!is_allowed_update_url("https://github.com.evil.com/Wav.dmg"));
    }

    #[test]
    fn test_sha256_vectors() {
        let h_empty = Sha256::new();
        assert_eq!(
            h_empty.finalize_hex(),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
        let mut h_abc = Sha256::new();
        h_abc.update(b"abc");
        assert_eq!(
            h_abc.finalize_hex(),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }
}
