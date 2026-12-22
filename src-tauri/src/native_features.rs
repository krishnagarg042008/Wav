use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use souvlaki::{
    MediaControlEvent, MediaControls, MediaMetadata, MediaPlayback, MediaPosition, PlatformConfig,
};
use std::cell::RefCell;
use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::mpsc::{self, Sender};
use std::sync::Mutex;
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
    let toggle_pill = MenuItem::with_id(app, "toggle_pill", "Toggle Dynamic Pill", true, None::<&str>)?;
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
            &toggle_pill,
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
            "toggle_pill" => {
                let _ = app.emit("wav-tray-action", "toggle-pill");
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
                if let Some(w) = app.get_webview_window("pill") {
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
                    let changed = guard.0 != payload.title
                        || guard.1 != payload.is_playing
                        || (payload.position - guard.2).abs() >= 3.5;
                    if changed {
                        *guard = (payload.title.clone(), payload.is_playing, payload.position);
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

pub struct DiscordRpcState {
    tx: Mutex<Sender<DiscordCmd>>,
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
    let (tx, rx) = mpsc::channel::<DiscordCmd>();

    std::thread::spawn(move || {
        let mut conn: Option<IpcStream> = None;
        let mut active_client_id = String::new();
        let mut last_fail: Option<Instant> = None;
        let mut failed_cid = String::new();
        let mut last_title = String::new();
        let mut nonce: u64 = 1;

        while let Ok(cmd) = rx.recv() {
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
                        if write_ipc_frame(stream, 1, &frame).is_err() {
                            conn = None;
                        } else {
                            let _ = read_ipc_frame(stream);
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
                            let _ = write_ipc_frame(stream, 1, &frame);
                            let _ = read_ipc_frame(stream);
                        }
                        continue;
                    }

                    let title_changed = last_title != p.title;
                    last_title = p.title.clone();

                    if conn.is_none() || active_client_id != cid {
                        if !title_changed && failed_cid == cid {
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

                        if p.is_playing && p.duration > 1.0 && p.position >= 0.0 {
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

    DiscordRpcState { tx: Mutex::new(tx) }
}

#[tauri::command]
pub fn update_discord_rpc(state: State<DiscordRpcState>, payload: DiscordRpcPayload) {
    if let Ok(tx) = state.tx.lock() {
        let _ = tx.send(DiscordCmd::Update(payload));
    }
}

#[tauri::command]
pub fn clear_discord_rpc(state: State<DiscordRpcState>) {
    if let Ok(tx) = state.tx.lock() {
        let _ = tx.send(DiscordCmd::Clear);
    }
}

// =========================================================
// 4. NATIVE IN-APP AUTO-UPDATER (non-blocking + atomic swap)
// =========================================================

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct UpdateInfo {
    pub current_version: String,
    pub latest_version: String,
    pub has_update: bool,
    pub release_notes: String,
    pub download_url: Option<String>,
    pub release_page_url: String,
}

fn parse_semver(v: &str) -> (u64, u64, u64) {
    let clean = v.trim().trim_start_matches('v').trim_start_matches('V');
    let mut parts = clean.split('.');
    let major = parts.next().and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
    let minor = parts.next().and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
    let patch = parts
        .next()
        .and_then(|s| s.split('-').next().and_then(|n| n.parse::<u64>().ok()))
        .unwrap_or(0);
    (major, minor, patch)
}

#[tauri::command]
pub async fn check_for_update() -> Result<UpdateInfo, String> {
    let current = env!("CARGO_PKG_VERSION").to_string();
    let client = crate::shared_http_client();

    let repos = ["krishnagarg042008/dhwave", "krishnagarg042008/wav"];

    let mut release: Option<Value> = None;
    for repo in repos {
        let url = format!("https://api.github.com/repos/{}/releases/latest", repo);
        if let Ok(res) = client
            .get(&url)
            .header("User-Agent", "Wav-Updater/1.1")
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
    let has_update = parse_semver(&latest_clean) > parse_semver(&current);
    let release_notes = rel
        .get("body")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let release_page_url = rel
        .get("html_url")
        .and_then(|v| v.as_str())
        .unwrap_or("https://github.com/krishnagarg042008/dhwave/releases/latest")
        .to_string();

    let mut download_url: Option<String> = None;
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
                .map(|s| s.to_string());

            #[cfg(target_os = "macos")]
            if name.ends_with(".dmg") {
                download_url = dl;
                break;
            }
            #[cfg(target_os = "windows")]
            if name.ends_with("-setup.exe") || name.ends_with(".exe") {
                download_url = dl;
                break;
            }
            #[cfg(not(any(target_os = "macos", target_os = "windows")))]
            let _ = (name, dl);
        }
    }

    Ok(UpdateInfo {
        current_version: current,
        latest_version: latest_clean,
        has_update,
        release_notes,
        download_url,
        release_page_url,
    })
}

#[tauri::command]
pub async fn install_app_update(app: AppHandle, download_url: String) -> Result<String, String> {
    if !download_url.starts_with("https://") {
        return Err("Invalid update URL.".to_string());
    }

    let _ = app.emit(
        "wav-update-progress",
        json!({ "status": "Downloading update...", "percent": 15 }),
    );

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(180))
        .build()
        .map_err(|e| e.to_string())?;

    let res = client
        .get(&download_url)
        .header("User-Agent", "Wav-Updater/1.1")
        .send()
        .await
        .map_err(|e| format!("Download failed: {}", e))?;

    if !res.status().is_success() {
        return Err(format!("Download HTTP {}", res.status()));
    }

    let bytes = res
        .bytes()
        .await
        .map_err(|e| format!("Failed reading update file: {}", e))?
        .to_vec();

    let _ = app.emit(
        "wav-update-progress",
        json!({ "status": "Installing update...", "percent": 75 }),
    );

    #[cfg(target_os = "macos")]
    {
        let app_clone = app.clone();
        tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
            let dmg_path = PathBuf::from("/tmp/Wav-update.dmg");
            let mnt_path = PathBuf::from("/tmp/wav-update-mnt");
            std::fs::write(&dmg_path, &bytes).map_err(|e| format!("Write DMG failed: {}", e))?;

            let _ = std::process::Command::new("hdiutil")
                .args(["detach", "/tmp/wav-update-mnt", "-quiet"])
                .status();

            let attach = std::process::Command::new("hdiutil")
                .args([
                    "attach",
                    "/tmp/Wav-update.dmg",
                    "-nobrowse",
                    "-quiet",
                    "-mountpoint",
                    "/tmp/wav-update-mnt",
                ])
                .status()
                .map_err(|e| format!("hdiutil attach failed: {}", e))?;

            if !attach.success() {
                let _ = std::fs::remove_file(&dmg_path);
                return Err("Could not mount update DMG.".to_string());
            }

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
                    let _ = std::process::Command::new("hdiutil")
                        .args(["detach", "/tmp/wav-update-mnt", "-quiet"])
                        .status();
                    let _ = std::fs::remove_file(&dmg_path);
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
                .map_err(|e| format!("Install copy failed: {}", e))?;

            let _ = std::process::Command::new("hdiutil")
                .args(["detach", "/tmp/wav-update-mnt", "-quiet"])
                .status();
            let _ = std::fs::remove_file(&dmg_path);

            if !cp.success() || !staging_app.is_dir() {
                let _ = std::fs::remove_dir_all(&staging_app);
                return Err("Could not copy Wav.app into /Applications.".to_string());
            }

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

            let _ = std::process::Command::new("xattr")
                .args(["-cr", "/Applications/Wav.app"])
                .status();

            let _ = app_clone.emit(
                "wav-update-progress",
                json!({ "status": "Relaunching Wav...", "percent": 100 }),
            );

            let _ = std::process::Command::new("open")
                .args(["-n", "/Applications/Wav.app"])
                .spawn();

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
            let temp_dir = std::env::temp_dir();
            let exe_path = temp_dir.join("Wav-update-setup.exe");
            std::fs::write(&exe_path, &bytes)
                .map_err(|e| format!("Write installer failed: {}", e))?;

            let _ = app_clone.emit(
                "wav-update-progress",
                json!({ "status": "Launching installer...", "percent": 100 }),
            );

            std::process::Command::new(&exe_path)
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
        let _ = bytes;
        Err("Auto-install is supported on macOS and Windows.".to_string())
    }
}
