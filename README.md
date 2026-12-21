# Dhwave

A standalone desktop music player for **macOS** and **Windows**, built with **Tauri v2**, **Rust**, and **React**.

## Download

Get the latest installer from [GitHub Releases](https://github.com/krishnagarg042008/dhwave/releases/latest):

| Platform | File | How to Install |
| :--- | :--- | :--- |
| **Windows (x64)** | `Dhwave_1.0.0_x64-setup.exe` or `.msi` | Run the installer and follow the setup steps |
| **macOS (Apple Silicon)** | `Dhwave_1.0.0_aarch64.dmg` | Open the `.dmg` and drag **Dhwave** into **Applications** |

### First-Run Warning (Unsigned Open-Source App)

Since this app is not signed with a paid developer certificate, your OS may show a security prompt on the first launch:

* **Windows:** Click **More info** -> **Run anyway** on the SmartScreen popup.
* **macOS:** Open Terminal and run this command once:
  ```bash
  xattr -cr /Applications/Dhwave.app



node << 'EOF'
const fs = require("fs");
const T = String.fromCharCode(96).repeat(3);
const B = String.fromCharCode(96);

const readme = `# Dhwave

A standalone desktop music player for **macOS** and **Windows**, built with **Tauri v2**, **Rust**, and **React**.

## Download

Get the latest installer from [GitHub Releases](https://github.com/krishnagarg042008/dhwave/releases/latest):

| Platform | File | How to Install |
| :--- | :--- | :--- |
| **Windows (x64)** | ${B}Dhwave_1.0.0_x64-setup.exe${B} or ${B}.msi${B} | Run the installer and follow the setup steps |
| **macOS (Apple Silicon)** | ${B}Dhwave_1.0.0_aarch64.dmg${B} | Open the ${B}.dmg${B} and drag **Dhwave** into **Applications** |

### First-Run Warning (Unsigned Open-Source App)

Since this app is not signed with a paid developer certificate, your OS may show a security prompt on the first launch:

* **Windows:** Click **More info** -> **Run anyway** on the SmartScreen popup.
* **macOS:** Open Terminal and run this command once:
  ${T}bash
  xattr -cr /Applications/Dhwave.app
  ${T}

## Key Features

* **YouTube Music + Local Lossless:** Stream YouTube Music art tracks (via an internal local audio bridge) or play local FLAC, WAV, MP3, M4A, and OGG files.
* **Live Search & Queue Controls:** Instant search recommendations, recent searches, **Play Next**, and automatic Up Next radio.
* **5-Source Synced Lyrics:** Fetches lyrics from LRCLIB, YouTube Music, KuGou, NetEase, and Lyrics.ovh with 60fps liquid highlight, manual sync offset (±0.25s), and a **Fix** picker that saves your preferred match.
* **Hinglish & Hindi Lyrics:** One-click switch between **Original**, **Hinglish**, and **Hindi** translations.
* **Playlists & Universal Importer:** Create local playlists or import public playlists from **Spotify**, **Apple Music**, and **YouTube Music**.
* **Desk Mode & Dynamic Pill:** Press ${B}D${B} for full-screen Desk Mode, ${B}P${B} for the always-on-top floating Dynamic Pill, or export lyric cards via **Lyric Poster Studio**.
* **Audio Lab & Wrapped:** 10-band EQ presets, reverb, procedural ambient sounds (Rain, Vinyl, Cafe), A-B chorus looping, timestamped bookmarks, and private on-device listening stats.

## Keyboard Shortcuts

| Key | Action |
| :--- | :--- |
| ${B}Space${B} | Play / Pause |
| ${B}D${B} | Toggle Desk Mode |
| ${B}P${B} | Toggle Floating Dynamic Pill |

## Run Locally (Developers)

${T}bash
npm install
npm run tauri dev
${T}

To build a standalone installer locally:

${T}bash
npm run tauri build
${T}
`;

fs.writeFileSync("README.md", readme);
console.log("README.md created successfully!");
