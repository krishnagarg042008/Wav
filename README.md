<div align="center">
  <img src="app-icon.png" alt="Wav Logo" width="110" />
  <h1>Wav</h1>
  <p><strong>A minimal, native desktop music player for macOS & Windows.</strong></p>
  <p>Built with Tauri v2, Rust, and React — dynamic artwork backdrops, multi-source synced lyrics, lossless local playback, and real-time Jam Rooms.</p>
</div>

---

## What's New in v1.1.4

* **Last Played Song Restore** — Reopen Wav to see your last played song (YT Music, Offline Vault, or Local) right in the player bar at its saved position with artwork, ambient colors, and lyrics, ready to resume on Play.
* **Security & Reliability Hardening** — Per-launch auth tokens and path/origin allowlists on local servers, strict CSP, atomic offline vault index, download timeouts, SHA-256 verified auto-updater with prerelease-aware semver, coalesced Discord RPC queue with strict backoff, and bounded Jam relay.
* **Faster Lyrics & Smoother Playback** — Parallelized 5-source lyrics fetching, binary-search lyric sync, buffering-aware lyrics clock and stats, fixed search spinner & playlist import cancellation races, `ResizeObserver` + cached-gradient visualizer, and persistent `localPath` playlists.
* **CI Quality Gate** — Automated TypeScript typechecking and Rust unit tests (`cargo test`) on every release build.

---

## Previously in v1.1.2

* **Native Media Keys & AirPods Controls** — Control playback from your keyboard, AirPods, macOS Control Center / Lock Screen, and Windows Media Overlay.
* **Menu Bar / System Tray** — Live track status with Play/Pause, Next, Previous, and Dynamic Pill controls right from your top bar.
* **Discord Rich Presence** — Live *"Listening to [Track] on Wav"* status with album artwork and synced progress bar.
* **In-App Auto-Updater** — Automatic GitHub Release checks with one-click download and relaunch.
* **Audio-Reactive Visualizer & Vinyl Mode** — Real-time FFT frequency bars and spinning vinyl platter with animated tonearm in Now Playing and Desk Mode.
* **Local Music Folder Auto-Scanner** — Point Wav to `~/Music` or any folder to index FLAC, WAV, MP3, and M4A tracks with embedded cover art.
* **Smart Offline Vault** — One-click offline track caching (via `yt-dlp`) with full 10-band EQ, Reverb, and live FFT visualizer support.
* **Smooth Crossfade & Drag-and-Drop Queue** — Seamless track transitions, pointer drag reordering, Save Queue as Playlist, and instant Clear.
* **Wav Jam Room (Listen Together)** — Share a short room code (`WAV-XXXX`) to listen in sync with friends across macOS and Windows with live room chat.

---

## Core Features

* **YouTube Music + Local Lossless Audio** — Stream directly or play local FLAC/WAV/MP3 files.
* **5-Source Synced Lyrics Engine** — Word/line synced lyrics (LRCLIB, YT Music, KuGou, NetEase) with Hindi translation, Hinglish transliteration, and manual sync picker.
* **Playlist Importer** — Import public playlists from YouTube Music, Spotify, and Apple Music.
* **Audio Lab** — 10-band parametric EQ presets, Convolution Reverb (Room, Hall, Cathedral), and layered ambient soundscapes (Rain, Vinyl, Cafe).
* **Dynamic Pill & Desk Mode** — Floating always-on-top mini pill (`P`) and full-screen ambient clock canvas (`D`).
* **Poster Studio & Wrapped** — Export lyric posters as PNGs and track personal listening stats.

---

## Download & Install

Grab the latest installers from [**GitHub Releases**](https://github.com/krishnagarg042008/wav/releases/latest).

### macOS (Apple Silicon) — Recommended 1-Line Install
Because Wav is free and open-source (not Apple-notarized), macOS Gatekeeper flags browser-downloaded `.dmg` files as "damaged". Run this single command in Terminal to install cleanly with zero warnings:

```bash
DMG_URL=$(curl -fsSL https://api.github.com/repos/krishnagarg042008/wav/releases/latest | grep -o 'https://[^"]*\.dmg' | head -n 1) && curl -fsSL -o /tmp/Wav.dmg "$DMG_URL" && hdiutil attach /tmp/Wav.dmg -nobrowse -quiet -mountpoint /tmp/wav-mnt && rm -rf /Applications/Wav.app && cp -R /tmp/wav-mnt/Wav.app /Applications/ && hdiutil detach /tmp/wav-mnt -quiet && xattr -cr /Applications/Wav.app && rm -f /tmp/Wav.dmg && open -a Wav
```

<details>
<summary>Already downloaded the <code>.dmg</code> manually?</summary>

1. Drag **Wav.app** into your **Applications** folder.
2. Run once in Terminal:
   ```bash
   xattr -cr /Applications/Wav.app
   ```
3. Open **Wav** normally.
</details>

### Windows (x64)
1. Download `Wav_1.1.4_x64-setup.exe` (or `.msi`) from [**Releases**](https://github.com/krishnagarg042008/wav/releases/latest).
2. Run the installer (if Windows SmartScreen appears, click **More info → Run anyway**).

---

## Optional: Enable 1-Click Offline Caching

Wav automatically detects `yt-dlp` to power the **Save Offline** button:
* **macOS:** `brew install yt-dlp`
* **Windows:** `winget install yt-dlp.yt-dlp`

---

## Keyboard Shortcuts

| Key | Action |
| :--- | :--- |
| `Space` | Play / Pause |
| `D` | Toggle Desk Mode |
| `P` | Toggle Floating Dynamic Pill |
| `Esc` | Exit Desk Mode |
