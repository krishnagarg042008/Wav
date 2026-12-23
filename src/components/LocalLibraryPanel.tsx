import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  Check,
  Copy,
  Disc3,
  Download,
  FolderOpen,
  HardDrive,
  ListStart,
  Loader2,
  Play,
  RefreshCw,
  Search,
  Trash2,
  WifiOff,
} from "lucide-react";
import { CoverImage } from "./CoverImage";

export interface ScannedLocalTrack {
  path: string;
  stream_url: string;
  title: string;
  artist: string;
  album: string;
  duration_sec: number;
  duration_text: string;
  format: string;
  cover_data_url?: string | null;
}

export interface OfflineTrackEntry {
  yt_id: string;
  title: string;
  artist: string;
  album: string;
  duration_text: string;
  thumbnail?: string | null;
  file_path: string;
  stream_url: string;
  size_mb: number;
  cached_at: number;
}

interface YtdlpStatus {
  installed: boolean;
  path?: string | null;
  version?: string | null;
}

interface LocalLibraryPanelProps {
  offlineTracks: OfflineTrackEntry[];
  onRefreshOffline: () => void;
  onRemoveOffline: (ytId: string) => void;
  onPlayLocalList: (tracks: ScannedLocalTrack[], startIndex: number) => void;
  onPlayOfflineList: (tracks: OfflineTrackEntry[], startIndex: number) => void;
  onPlayNextLocal: (track: ScannedLocalTrack) => void;
  onToast: (msg: string) => void;
}

const FOLDER_STORAGE_KEY = "wav_local_music_folders_v1";

export function LocalLibraryPanel({
  offlineTracks,
  onRefreshOffline,
  onRemoveOffline,
  onPlayLocalList,
  onPlayOfflineList,
  onPlayNextLocal,
  onToast,
}: LocalLibraryPanelProps) {
  const [tab, setTab] = useState<"folders" | "offline">("folders");
  const [folders, setFolders] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(FOLDER_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed)
        ? parsed.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
        : [];
    } catch {
      return [];
    }
  });
  const [tracks, setTracks] = useState<ScannedLocalTrack[]>([]);
  const [scanning, setScanning] = useState(false);
  const [filter, setFilter] = useState("");
  const [ytdlp, setYtdlp] = useState<YtdlpStatus | null>(null);
  const [copiedCmd, setCopiedCmd] = useState(false);
  const scanReqRef = useRef(0);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const scanAllFolders = async (folderList: string[]) => {
    const reqId = ++scanReqRef.current;
    if (folderList.length === 0) {
      setTracks([]);
      setScanning(false);
      return;
    }
    setScanning(true);
    try {
      const all: ScannedLocalTrack[] = [];
      const seen = new Set<string>();
      for (const f of folderList) {
        if (scanReqRef.current !== reqId) return;
        try {
          const found = await invoke<ScannedLocalTrack[]>("scan_local_music_folder", {
            folder: f,
          });
          if (scanReqRef.current !== reqId) return;
          for (const t of found) {
            if (!seen.has(t.path)) {
              seen.add(t.path);
              all.push(t);
            }
          }
        } catch {
          // Skip missing folder
        }
      }
      if (scanReqRef.current === reqId) setTracks(all);
    } finally {
      if (scanReqRef.current === reqId) setScanning(false);
    }
  };

  useEffect(() => {
    invoke<YtdlpStatus>("check_ytdlp_status")
      .then(setYtdlp)
      .catch(() => {});

    if (folders.length > 0) {
      scanAllFolders(folders);
    } else {
      invoke<string | null>("get_default_music_dir")
        .then((def) => {
          if (def) {
            const next = [def];
            setFolders(next);
            localStorage.setItem(FOLDER_STORAGE_KEY, JSON.stringify(next));
            scanAllFolders(next);
          }
        })
        .catch(() => {});
    }
  }, []);

  const handleAddFolder = async () => {
    try {
      const picked = await invoke<string | null>("pick_music_folder");
      if (!picked) return;
      const clean = picked.replace(/[\\/]+$/, "");
      const next = folders.includes(clean) ? folders : [...folders, clean];
      setFolders(next);
      localStorage.setItem(FOLDER_STORAGE_KEY, JSON.stringify(next));
      onToast(`Scanning ${clean}...`);
      await scanAllFolders(next);
    } catch (e) {
      onToast("Folder pick failed: " + String(e));
    }
  };

  const handleRemoveFolder = (f: string) => {
    const next = folders.filter((x) => x !== f);
    setFolders(next);
    localStorage.setItem(FOLDER_STORAGE_KEY, JSON.stringify(next));
    scanAllFolders(next);
  };

  const filteredLocal = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return tracks;
    return tracks.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.artist.toLowerCase().includes(q) ||
        t.album.toLowerCase().includes(q)
    );
  }, [tracks, filter]);

  const filteredOffline = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return offlineTracks;
    return offlineTracks.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.artist.toLowerCase().includes(q)
    );
  }, [offlineTracks, filter]);

  const isMac = navigator.userAgent.toLowerCase().includes("mac");
  const installCmd = isMac ? "brew install yt-dlp" : "winget install yt-dlp.yt-dlp";

  return (
    <div className="space-y-5 pb-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-[11px] uppercase tracking-[0.2em] text-white/45 font-semibold">
            Library & Offline Vault
          </p>
          <h2 className="text-2xl font-bold tracking-tight text-white mt-0.5">
            Local Folders & Offline Cache
          </h2>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex rounded-full bg-white/[0.06] border border-white/10 p-1">
            <button
              onClick={() => setTab("folders")}
              className={`px-3.5 py-1.5 rounded-full text-xs font-medium flex items-center gap-1.5 transition ${
                tab === "folders"
                  ? "bg-white text-black shadow"
                  : "text-white/70 hover:text-white"
              }`}
            >
              <HardDrive className="w-3.5 h-3.5" />
              <span>Local Folders ({tracks.length})</span>
            </button>
            <button
              onClick={() => {
                setTab("offline");
                onRefreshOffline();
              }}
              className={`px-3.5 py-1.5 rounded-full text-xs font-medium flex items-center gap-1.5 transition ${
                tab === "offline"
                  ? "bg-white text-black shadow"
                  : "text-white/70 hover:text-white"
              }`}
            >
              <WifiOff className="w-3.5 h-3.5" />
              <span>Offline Vault ({offlineTracks.length})</span>
            </button>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-white/40 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder={
              tab === "folders"
                ? "Filter scanned FLAC, MP3, WAV tracks..."
                : "Filter offline saved songs..."
            }
            className="w-full pl-10 pr-4 py-2 rounded-xl bg-white/[0.06] border border-white/10 text-sm text-white placeholder:text-white/35 focus:outline-none focus:border-white/25"
          />
        </div>

        {tab === "folders" && (
          <>
            <button
              onClick={handleAddFolder}
              className="px-3.5 py-2 rounded-xl bg-white text-black text-xs font-semibold flex items-center gap-1.5 hover:bg-white/90 transition"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>Add Music Folder</span>
            </button>
            <button
              onClick={() => scanAllFolders(folders)}
              disabled={scanning}
              className="px-3 py-2 rounded-xl bg-white/[0.08] border border-white/10 text-xs text-white/80 hover:bg-white/15 flex items-center gap-1.5 transition"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${scanning ? "animate-spin" : ""}`} />
              <span>Rescan</span>
            </button>
          </>
        )}
      </div>

      {tab === "folders" ? (
        <div className="space-y-4">
          {folders.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {folders.map((f) => (
                <div
                  key={f}
                  className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/[0.07] border border-white/10 text-xs text-white/75"
                >
                  <FolderOpen className="w-3 h-3 text-white/50" />
                  <span className="max-w-[260px] truncate">{f}</span>
                  <button
                    onClick={() => handleRemoveFolder(f)}
                    className="text-white/40 hover:text-red-300 transition"
                    title="Remove folder"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {scanning ? (
            <div className="py-16 flex flex-col items-center justify-center text-white/60 gap-2">
              <Loader2 className="w-6 h-6 animate-spin" />
              <p className="text-sm">Scanning audio files & embedded artwork...</p>
            </div>
          ) : filteredLocal.length === 0 ? (
            <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-10 text-center space-y-3">
              <Disc3 className="w-9 h-9 text-white/30 mx-auto" />
              <p className="text-sm text-white/75 font-medium">
                Koi local audio files nahi mile
              </p>
              <p className="text-xs text-white/45 max-w-md mx-auto">
                Apna Music ya Downloads folder add karo — Wav khud saare FLAC, WAV, MP3, aur M4A tracks cover art ke saath index kar dega.
              </p>
              <button
                onClick={handleAddFolder}
                className="px-4 py-2 rounded-xl bg-white text-black text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>Select Music Folder</span>
              </button>
            </div>
          ) : (
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] divide-y divide-white/[0.06] overflow-hidden">
              {filteredLocal.map((track, idx) => (
                <div
                  key={track.path}
                  onClick={() => onPlayLocalList(filteredLocal, idx)}
                  className="group flex items-center gap-3 px-3.5 py-2.5 hover:bg-white/[0.07] cursor-pointer transition"
                >
                  <div className="w-10 h-10 rounded-lg overflow-hidden bg-white/10 shrink-0 relative flex items-center justify-center">
                    {track.cover_data_url ? (
                      <img
                        src={track.cover_data_url}
                        alt={track.title}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <Disc3 className="w-5 h-5 text-white/45" />
                    )}
                    <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 flex items-center justify-center transition">
                      <Play className="w-4 h-4 text-white fill-white" />
                    </div>
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-white truncate">{track.title}</p>
                    <p className="text-xs text-white/50 truncate">
                      {track.artist} {track.album ? `· ${track.album}` : ""}
                    </p>
                  </div>
                  <span className="px-2 py-0.5 rounded bg-white/10 text-[10px] font-semibold text-white/70">
                    {track.format}
                  </span>
                  <span className="text-xs text-white/45 tabular-nums w-11 text-right">
                    {track.duration_text || "--:--"}
                  </span>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onPlayNextLocal(track);
                    }}
                    className="p-1.5 rounded-lg text-white/45 hover:text-white hover:bg-white/10 transition"
                    title="Play Next"
                  >
                    <ListStart className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <span
                  className={`w-2 h-2 rounded-full ${
                    ytdlp?.installed ? "bg-emerald-400" : "bg-amber-400"
                  }`}
                />
                <p className="text-xs font-semibold text-white">
                  {ytdlp?.installed
                    ? `Offline Engine Ready (yt-dlp ${ytdlp.version || ""})`
                    : "Install yt-dlp for 1-click YouTube offline downloads"}
                </p>
              </div>
              <p className="text-[11px] text-white/50">
                {ytdlp?.installed
                  ? "Kisi bhi song par Save Offline button dabao — full EQ, Reverb, aur live FFT Visualizer ke saath offline chalega."
                  : `Terminal me ek baar "${installCmd}" run karo, phir koi bhi song offline save kar sakte ho.`}
              </p>
            </div>
            {!ytdlp?.installed && (
              <button
                onClick={() => {
                  navigator.clipboard.writeText(installCmd).catch(() => {});
                  setCopiedCmd(true);
                  onToast(`Copied: ${installCmd}`);
                  if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
                  copyTimerRef.current = window.setTimeout(() => setCopiedCmd(false), 2000);
                }}
                className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs text-white flex items-center gap-1.5 transition"
              >
                {copiedCmd ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <code>{installCmd}</code>
              </button>
            )}
          </div>

          {filteredOffline.length === 0 ? (
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-10 text-center space-y-2">
              <Download className="w-8 h-8 text-white/30 mx-auto" />
              <p className="text-sm text-white/75 font-medium">No offline cached songs yet</p>
              <p className="text-xs text-white/45">
                Now Playing bar ya player screen me Save Offline icon par click karke kisi bhi song ko offline vault me store karo.
              </p>
            </div>
          ) : (
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] divide-y divide-white/[0.06] overflow-hidden">
              {filteredOffline.map((t, idx) => (
                <div
                  key={t.yt_id}
                  onClick={() => onPlayOfflineList(filteredOffline, idx)}
                  className="group flex items-center gap-3 px-3.5 py-2.5 hover:bg-white/[0.07] cursor-pointer transition"
                >
                  <div className="w-10 h-10 rounded-lg overflow-hidden bg-white/10 shrink-0 relative">
                    {t.thumbnail ? (
                      <CoverImage
                        src={t.thumbnail}
                        ytId={t.yt_id}
                        alt={t.title}
                        className="w-full h-full object-cover"
                        iconClassName="w-4 h-4 text-white/40"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center">
                        <WifiOff className="w-4 h-4 text-white/40" />
                      </div>
                    )}
                    <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 flex items-center justify-center transition">
                      <Play className="w-4 h-4 text-white fill-white" />
                    </div>
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-white truncate">{t.title}</p>
                    <p className="text-xs text-white/50 truncate">{t.artist}</p>
                  </div>
                  <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[10px] font-semibold">
                    {t.size_mb.toFixed(1)} MB · OFFLINE
                  </span>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemoveOffline(t.yt_id);
                    }}
                    className="p-1.5 rounded-lg text-white/40 hover:text-red-300 hover:bg-white/10 transition"
                    title="Remove from offline vault"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
