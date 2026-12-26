import {
  type ChangeEvent,
  type FormEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  BarChart3,
  Bookmark,
  Clock,
  Compass,
  Disc3,
  FolderPlus,
  Home,
  Library,
  ListMusic,
  ListPlus,
  ListStart,
  Loader2,
  Maximize2,
  Mic2,
  Monitor,
  Pause,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Repeat,
  Search,
  SkipBack,
  SkipForward,
  Sliders,
  Trash2,
  Volume2,
  VolumeX,
  Check,
  Download,
  GripVertical,
  HardDrive,
  Save,
  Settings,
  Sparkles,
  Users,
  Waves,
  X,
  Repeat1,
  Shuffle,
} from "lucide-react";
import { LiveBackdrop } from "./components/LiveBackdrop";
import { CoverImage } from "./components/CoverImage";
import { LyricsPanel } from "./components/LyricsPanel";
import { DeskMode } from "./components/DeskMode";
import { PosterStudioModal } from "./components/PosterStudioModal";
import { AudioLabPanel } from "./components/AudioLabPanel";
import { WrappedPanel } from "./components/WrappedPanel";
import { PlaylistsPanel } from "./components/PlaylistsPanel";
import { AudioVisualizer, VinylDisc } from "./components/AudioVisualizer";
import {
  LocalLibraryPanel,
  OfflineTrackEntry,
  ScannedLocalTrack,
} from "./components/LocalLibraryPanel";
import { JamChatMessage, JamPeer, JamRoomPanel } from "./components/JamRoomPanel";
import { SettingsModal, UpdateInfo } from "./components/SettingsModal";
// WAV_V110_WIRED
// WAV_PERFECTION_V112
// WAV_APP_DEEP_FIX
import {
  DEFAULT_PALETTE,
  ExtractedPalette,
  extractPaletteFromImage,
} from "./utils/colorExtractor";
import {
  ParsedLyrics,
  parseLyrics,
} from "./utils/lyricsParser";
import {
  AmbientKey,
  audioEngine,
  EQ_PRESETS,
  ReverbPreset,
} from "./utils/audioEngine";
import {
  BookmarkItem,
  loadBookmarks,
  loadWrapped,
  recordListeningTick,
  resetWrapped,
  saveBookmarks,
  TrackStat,
  WrappedData,
} from "./utils/statsStore";
import {
  addTrackToPlaylist,
  createPlaylist,
  deletePlaylist,
  loadPlaylists,
  PlaylistTrack,
  removeTrackFromPlaylist,
  UserPlaylist,
} from "./utils/playlistStore";
import { buildDynamicHomeFeed, RawMusicTrack } from "./utils/homeFeed";
import "./App.css";

declare global {
  interface Window {
    YT: any;
    onYouTubeIframeAPIReady?: () => void;
  }
}

interface Track {
  uid: string;
  source: "ytmusic" | "local";
  ytId?: string;
  localUrl?: string;
  localPath?: string;
  format?: string;
  title: string;
  artist: string;
  album?: string;
  durationText: string;
  thumbnail?: string;
  dataThumbnail?: string;
}

interface ResolvedLocalUrls {
  path: string;
  stream_url: string;
  cover_url?: string | null;
}

interface HomeShelf {
  id: string;
  eyebrow: string;
  title: string;
  tracks: Track[];
}

interface LyricsApiResult {
  synced_lyrics?: string | null;
  plain_lyrics?: string | null;
  track_name?: string | null;
  artist_name?: string | null;
  source: string;
}

const MOOD_CHIPS = [
  { label: "For You", query: "__DYNAMIC__" },
  { label: "Bollywood Hits", query: "top bollywood romantic songs" },
  { label: "Punjabi", query: "latest punjabi hits songs" },
  { label: "Late Night", query: "late night chill hindi lofi songs" },
  { label: "Arijit & Chill", query: "arijit singh best songs" },
  { label: "Hip-Hop", query: "indian hip hop desi rap hits" },
  { label: "Workout", query: "gym phonk high energy workout songs" },
];

function formatTime(sec: number): string {
  if (!isFinite(sec) || sec < 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function durationTextToSec(text?: string): number {
  if (!text) return 0;
  const parts = text.split(":").map((n) => parseInt(n, 10));
  if (parts.some((n) => isNaN(n))) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

function extractYouTubeId(input: string): string | null {
  const match = input.match(
    /(?:youtube\.com\/watch\?v=|youtu\.be\/|music\.youtube\.com\/watch\?v=)([a-zA-Z0-9_-]{11})/
  );
  return match ? match[1] : null;
}

function getTrackKey(track: Track): string {
  if (track.ytId) return `yt:${track.ytId}`;
  if (track.localPath) return `path:${track.localPath}`;
  return `local:${track.title.toLowerCase()}::${track.artist.toLowerCase()}`;
}

function toTrack(r: RawMusicTrack): Track {
  return {
    uid: `ytm-${r.id}-${Math.random().toString(36).slice(2, 7)}`,
    source: "ytmusic",
    ytId: r.id,
    title: r.title,
    artist: r.artist,
    album: r.album,
    durationText: r.duration,
    thumbnail: r.thumbnail,
  };
}

function toPlaylistTrack(t: Track): PlaylistTrack {
  const isEphemeral =
    !t.localUrl ||
    t.localUrl.startsWith("blob:") ||
    t.localUrl.startsWith("http://127.0.0.1:");
  return {
    id: t.uid,
    source: t.source,
    ytId: t.ytId,
    localPath: t.localPath,
    localUrl: isEphemeral ? undefined : t.localUrl,
    format: t.format,
    title: t.title,
    artist: t.artist,
    album: t.album,
    durationText: t.durationText,
    thumbnail: t.thumbnail?.startsWith("http://127.0.0.1:") ? undefined : t.thumbnail,
  };
}

function fromPlaylistTrack(t: PlaylistTrack): Track {
  const isEphemeral =
    !t.localUrl ||
    t.localUrl.startsWith("blob:") ||
    t.localUrl.startsWith("http://127.0.0.1:");
  return {
    uid: `${t.id}-${Math.random().toString(36).slice(2, 6)}`,
    source: t.source,
    ytId: t.ytId,
    localPath: t.localPath,
    localUrl: isEphemeral ? undefined : t.localUrl,
    format: t.format,
    title: t.title,
    artist: t.artist,
    album: t.album,
    durationText: t.durationText,
    thumbnail: t.thumbnail?.startsWith("http://127.0.0.1:") ? undefined : t.thumbnail,
  };
}

const LAST_PLAYED_KEY = "wav_last_played_v1";

function saveLastPlayed(track: Track | null, position: number) {
  if (!track) return;
  if (track.source === "ytmusic" && !track.ytId) return;
  if (track.source === "local" && !track.localPath) return;
  try {
    const safePos = isFinite(position) && position > 0 ? Math.floor(position) : 0;
    localStorage.setItem(
      LAST_PLAYED_KEY,
      JSON.stringify({
        track: toPlaylistTrack(track),
        position: safePos,
        savedAt: Date.now(),
      })
    );
  } catch {}
}

function loadLastPlayed(): { track: Track; position: number } | null {
  try {
    const raw = localStorage.getItem(LAST_PLAYED_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { track?: Partial<PlaylistTrack>; position?: unknown };
    const pt = parsed?.track;
    if (
      !pt ||
      typeof pt !== "object" ||
      typeof pt.id !== "string" ||
      (pt.source !== "ytmusic" && pt.source !== "local") ||
      typeof pt.title !== "string" ||
      typeof pt.artist !== "string"
    ) {
      return null;
    }
    if (pt.source === "ytmusic" && !pt.ytId) return null;
    if (pt.source === "local" && !pt.localPath) return null;
    const pos =
      typeof parsed.position === "number" && isFinite(parsed.position) && parsed.position > 0
        ? parsed.position
        : 0;
    return {
      track: fromPlaylistTrack(pt as PlaylistTrack),
      position: pos,
    };
  } catch {
    return null;
  }
}

export default function App() {
  const [view, setView] = useState<
    "home" | "search" | "playlists" | "library" | "jam" | "player" | "audiolab" | "wrapped"
  >("home");
  const [playerSideTab, setPlayerSideTab] = useState<"none" | "lyrics" | "queue">("none");
  const [deskMode, setDeskMode] = useState(false);
  const [posterLines, setPosterLines] = useState<string[] | null>(null);
  const [vinylMode, setVinylMode] = useState<boolean>(() => {
    try { return localStorage.getItem("wav_vinyl_v1") === "1"; } catch { return false; }
  });
  const [shuffle, setShuffle] = useState<boolean>(() => {
    try { return localStorage.getItem("wav_shuffle_v1") === "1"; } catch { return false; }
  });
  const [repeatMode, setRepeatMode] = useState<"off" | "all" | "one">(() => {
    try {
      const v = localStorage.getItem("wav_repeat_v1");
      return v === "off" || v === "one" || v === "all" ? v : "all";
    } catch {
      return "all";
    }
  });
  const [dragFileHover, setDragFileHover] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);

  const [discordEnabled, setDiscordEnabled] = useState<boolean>(() => {
    try { return localStorage.getItem("wav_discord_enabled_v1") === "1"; } catch { return false; }
  });
  const [discordClientId, setDiscordClientId] = useState<string>(() => {
    try { return localStorage.getItem("wav_discord_client_id_v1") || ""; } catch { return ""; }
  });
  const [crossfadeEnabled, setCrossfadeEnabled] = useState<boolean>(() => {
    try { const v = localStorage.getItem("wav_crossfade_enabled_v1"); return v === null ? true : v === "1"; } catch { return true; }
  });
  const [crossfadeSec, setCrossfadeSec] = useState<number>(() => {
    try {
      const n = Number(localStorage.getItem("wav_crossfade_sec_v1"));
      return isFinite(n) && n >= 2 && n <= 8 ? n : 4;
    } catch {
      return 4;
    }
  });

  const [offlineTracks, setOfflineTracks] = useState<OfflineTrackEntry[]>([]);
  const [cachingYtIds, setCachingYtIds] = useState<Record<string, boolean>>({});
  const [dragQueueIdx, setDragQueueIdx] = useState<number | null>(null);
  const [dragOverQueueIdx, setDragOverQueueIdx] = useState<number | null>(null);
  const suppressQueueClickRef = useRef(false);

  const [jamRoomCode, setJamRoomCode] = useState<string | null>(null);
  const [jamRole, setJamRole] = useState<"host" | "guest" | null>(null);
  const [jamUserName, setJamUserName] = useState<string>(() => {
    try { return localStorage.getItem("wav_jam_name_v1") || "Listener"; } catch { return "Listener"; }
  });
  const [jamPeers, setJamPeers] = useState<JamPeer[]>([]);
  const [jamMessages, setJamMessages] = useState<JamChatMessage[]>([]);
  const [jamStatus, setJamStatus] = useState<"idle" | "connecting" | "connected" | "error">("idle");
  const [jamError, setJamError] = useState<string | null>(null);
  const [jamHostTrackTitle, setJamHostTrackTitle] = useState<string | null>(null);

  const [query, setQuery] = useState("");
  const [sugOpen, setSugOpen] = useState(false);
  const [sugLoading, setSugLoading] = useState(false);
  const [sugQueries, setSugQueries] = useState<string[]>([]);
  const [sugTracks, setSugTracks] = useState<Track[]>([]);
  const [activeSugIdx, setActiveSugIdx] = useState(-1);
  const [recentSearches, setRecentSearches] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem("dhwave_recent_searches_v1");
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed)
        ? parsed.filter((x): x is string => typeof x === "string" && x.trim().length > 0).slice(0, 6)
        : [];
    } catch {
      return [];
    }
  });
  const searchBoxRef = useRef<HTMLFormElement | null>(null);
  const sugReqIdRef = useRef(0);
  const [activeMood, setActiveMood] = useState<string>("For You");
  const [loadingHome, setLoadingHome] = useState(true);
  const [homeShelves, setHomeShelves] = useState<HomeShelf[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<Track[]>([]);
  const [loadingRadio, setLoadingRadio] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [queue, setQueue] = useState<Track[]>([]);
  const [currentIndex, setCurrentIndex] = useState<number>(-1);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [ytApiFailed, setYtApiFailed] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(85);
  const [muted, setMuted] = useState(false);
  const [palette, setPalette] = useState<ExtractedPalette>(DEFAULT_PALETTE);

  const [lyrics, setLyrics] = useState<ParsedLyrics | null>(null);
  const [loadingLyrics, setLoadingLyrics] = useState(false);

  const [eqGains, setEqGains] = useState<number[]>([...EQ_PRESETS.flat.gains]);
  const [activePreset, setActivePreset] = useState<string>("flat");
  const [reverb, setReverb] = useState<ReverbPreset>("off");
  const [ambient, setAmbient] = useState<Record<AmbientKey, number>>({
    rain: 0,
    vinyl: 0,
    cafe: 0,
  });

  const [loopA, setLoopA] = useState<number | null>(null);
  const [loopB, setLoopB] = useState<number | null>(null);
  const [bookmarks, setBookmarks] = useState<BookmarkItem[]>([]);
  const [wrapped, setWrapped] = useState<WrappedData>(() => loadWrapped());

  // Playlists & Add-to-Playlist modal
  const [playlists, setPlaylists] = useState<UserPlaylist[]>(() =>
    loadPlaylists()
  );
  const [addModalTrack, setAddModalTrack] = useState<Track | null>(null);
  const [quickPlName, setQuickPlName] = useState("");
  const toastTimerRef = useRef<number | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const ytReadyRef = useRef(false);
  const pendingYtIdRef = useRef<string | null>(null);
  const consecutiveErrRef = useRef(0);
  const activeSourceRef = useRef<"ytmusic" | "local" | null>(null);
  const effVolRef = useRef(85);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const playNextRef = useRef<() => void>(() => {});
  const playPrevRef = useRef<() => void>(() => {});
  const togglePlayRef = useRef<() => void>(() => {});
  const loopRef = useRef<{ a: number | null; b: number | null }>({
    a: null,
    b: null,
  });

  const offlineTracksRef = useRef<OfflineTrackEntry[]>([]);
  offlineTracksRef.current = offlineTracks;
  const setPlaybackRef = useRef<(play: boolean) => void>(() => {});
  const handleSeekRef = useRef<(sec: number) => void>(() => {});
  const audioRefB = useRef<HTMLAudioElement | null>(null);
  const activeLocalDeckRef = useRef<0 | 1>(0);
  const localFadeOutTimerRef = useRef<number | null>(null);
  const crossfadeLockRef = useRef<string | null>(null); // WAV_APP_OPT_V1
  const preloadedTargetRef = useRef<string | null>(null);
  const nextAutoIdxRef = useRef<{ forUid: string; nextIdx: number } | null>(null);
  const pendingCrossfadeHandoffRef = useRef<{
    uid: string;
    fromSource: "yt" | "local";
    durationSec: number;
  } | null>(null);
  const lastAdvanceAtRef = useRef<number>(0);
  const trackLoadedAtRef = useRef<number>(0);
  const ytErrTimerRef = useRef<number | null>(null);
  const suppressClickTimerRef = useRef<number | null>(null);
  const blobUrlsRef = useRef<Set<string>>(new Set());
  const homeReqIdRef = useRef<number>(0);
  const searchReqIdRef = useRef<number>(0);
  const queueRef = useRef<Track[]>(queue);
  queueRef.current = queue;
  const currentIndexRef = useRef<number>(currentIndex);
  currentIndexRef.current = currentIndex;
  const modalsOpenRef = useRef(false);
  modalsOpenRef.current = Boolean(posterLines || addModalTrack || settingsOpen);
  const isBufferingRef = useRef(isBuffering);
  isBufferingRef.current = isBuffering;
  const restoredUidRef = useRef<string | null>(null);
  const pendingRestoreSeekRef = useRef<number>(0);
  const pendingYtSeekRef = useRef<number>(0);
  const [restorePlayNonce, setRestorePlayNonce] = useState(0);
  const currentTimeRef = useRef(0);
  currentTimeRef.current = currentTime;
  const currentTrackRef = useRef<Track | null>(null);
  const viewRef = useRef(view);
  viewRef.current = view;
  const shuffleRef = useRef(shuffle);
  shuffleRef.current = shuffle;
  const repeatModeRef = useRef(repeatMode);
  repeatModeRef.current = repeatMode;
  const handleTrackEndedRef = useRef<() => void>(() => {});
  const toggleShuffleRef = useRef<() => void>(() => {});
  const cycleRepeatModeRef = useRef<() => void>(() => {});
  const playbackMetaRef = useRef({ currentTime: 0, duration: 0 });
  playbackMetaRef.current = { currentTime, duration };
  const jamSessionRef = useRef(0);
  const jamPollInFlightSidRef = useRef<number | null>(null);
  const jamBackoffMsRef = useRef(2500);
  const jamLocalServerOffsetRef = useRef<number | null>(null);
  const jamSeekTimerRef = useRef<number | null>(null);
  const prefsHydratedRef = useRef(false);
  const jamPollTimerRef = useRef<number | null>(null);
  const jamLastIdRef = useRef<string | null>(null);
  const jamSeenIdsRef = useRef<Set<string>>(new Set());
  const jamPeersMapRef = useRef<Map<string, JamPeer & { lastSeen: number }>>(new Map());
  const jamPendingSyncRef = useRef<{ ytId: string; time: number; isPlaying: boolean; attempts: number } | null>(null);
  const jamClientIdRef = useRef<string>("wav-" + Math.random().toString(36).slice(2, 9));
  const jamStateRef = useRef<{
    code: string | null;
    role: "host" | "guest" | null;
    userName: string;
    track: Track | null;
    time: number;
    playing: boolean;
  }>({ code: null, role: null, userName: "Listener", track: null, time: 0, playing: false });

  const currentTrack = currentIndex >= 0 ? queue[currentIndex] ?? null : null;
  currentTrackRef.current = currentTrack;
  const activeOffline = currentTrack?.ytId
    ? offlineTracks.find((o) => o.yt_id === currentTrack.ytId) ?? null
    : null;
  const usesLocalAudio = Boolean(
    currentTrack &&
      ((currentTrack.source === "local" && currentTrack.localUrl) || activeOffline)
  );
  activeSourceRef.current = usesLocalAudio ? "local" : currentTrack?.source ?? null;
  jamStateRef.current = {
    code: jamRoomCode,
    role: jamRole,
    userName: jamUserName,
    track: currentTrack,
    time: currentTime,
    playing: isPlaying,
  };
  effVolRef.current = muted ? 0 : volume;

  const getLocalDeckEl = (idx: 0 | 1) => (idx === 0 ? audioRef.current : audioRefB.current);
  const getActiveLocalAudio = () => getLocalDeckEl(activeLocalDeckRef.current);
  const stopLocalFadeOutTimer = () => {
    if (localFadeOutTimerRef.current !== null) {
      window.clearTimeout(localFadeOutTimerRef.current);
      localFadeOutTimerRef.current = null;
    }
  };
  const stopAllLocalDecks = () => {
    stopLocalFadeOutTimer();
    audioRef.current?.pause();
    audioRefB.current?.pause();
    audioEngine.setDeckGainImmediate(0, activeLocalDeckRef.current === 0 ? 1 : 0);
    audioEngine.setDeckGainImmediate(1, activeLocalDeckRef.current === 1 ? 1 : 0);
  };

  const sendToYtBridge = (payload: {
    cmd: string;
    videoId?: string;
    time?: number;
    volume?: number;
    duration?: number;
  }) => {
    invoke("yt_command", {
      cmd: payload.cmd,
      videoId: payload.videoId ?? null,
      time: payload.time ?? null,
      volume: payload.volume ?? null,
      duration: payload.duration ?? null,
    }).catch(() => {});
  };
  const ambientActiveCount = Object.values(ambient).filter((v) => v > 0).length;

  const showToast = (msg: string) => {
    setStatusMsg(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setStatusMsg(null), 2400);
  };

  useEffect(() => {
    loopRef.current = { a: loopA, b: loopB };
  }, [loopA, loopB]);

  useEffect(() => {
    if (view === "wrapped") setWrapped(loadWrapped());
  }, [view]);

  const loadDynamicHome = async () => {
    const reqId = ++homeReqIdRef.current;
    setLoadingHome(true);
    setActiveMood("For You");
    try {
      const shelves = await buildDynamicHomeFeed();
      if (homeReqIdRef.current !== reqId) return;
      setHomeShelves(
        shelves.map((s) => ({
          id: s.id,
          eyebrow: s.eyebrow,
          title: s.title,
          tracks: s.tracks.map(toTrack),
        }))
      );
    } catch {
      if (homeReqIdRef.current === reqId) {
        showToast("Home feed load nahi hua — search karke play karo.");
      }
    } finally {
      if (homeReqIdRef.current === reqId) setLoadingHome(false);
    }
  };

  useEffect(() => {
    loadDynamicHome();
  }, []);

  // Restore last played song (paused) on app reopen
  useEffect(() => {
    let cancelled = false;
    const saved = loadLastPlayed();
    if (!saved) return;

    const applyRestored = (track: Track) => {
      if (cancelled || queueRef.current.length > 0) return;
      restoredUidRef.current = track.uid;
      pendingRestoreSeekRef.current = saved.position;
      setQueue([track]);
      setCurrentIndex(0);
      setIsPlaying(false);
      setCurrentTime(saved.position);
      setDuration(durationTextToSec(track.durationText));
      setBookmarks(loadBookmarks(getTrackKey(track)));
    };

    if (saved.track.source === "local" && saved.track.localPath) {
      invoke<ResolvedLocalUrls[]>("resolve_local_paths", { paths: [saved.track.localPath] })
        .then((res) => {
          const hit = res[0];
          if (!hit || cancelled || queueRef.current.length > 0) return;
          applyRestored({
            ...saved.track,
            localUrl: hit.stream_url,
            thumbnail: hit.cover_url || saved.track.thumbnail,
          });
        })
        .catch(() => {});
    } else {
      applyRestored(saved.track);
    }

    return () => {
      cancelled = true;
    };
  }, []);

  // Persist last played position before app closes/reloads
  useEffect(() => {
    const flushLastPlayed = () => {
      const tr = currentTrackRef.current;
      if (tr) saveLastPlayed(tr, currentTimeRef.current);
    };
    window.addEventListener("pagehide", flushLastPlayed);
    window.addEventListener("beforeunload", flushLastPlayed);
    return () => {
      window.removeEventListener("pagehide", flushLastPlayed);
      window.removeEventListener("beforeunload", flushLastPlayed);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      if (ytErrTimerRef.current) window.clearTimeout(ytErrTimerRef.current);
      if (suppressClickTimerRef.current) window.clearTimeout(suppressClickTimerRef.current);
      if (jamSeekTimerRef.current) window.clearTimeout(jamSeekTimerRef.current);
      for (const u of blobUrlsRef.current) {
        try { URL.revokeObjectURL(u); } catch {}
      }
      blobUrlsRef.current.clear();
    };
  }, []);

  useEffect(() => {
    invoke<boolean>("is_yt_engine_ready")
      .then((ready) => {
        if (ready) {
          ytReadyRef.current = true;
          setYtApiFailed(false);
          sendToYtBridge({ cmd: "volume", volume: effVolRef.current });
          if (pendingYtIdRef.current) {
            sendToYtBridge({ cmd: "load", videoId: pendingYtIdRef.current });
            pendingYtIdRef.current = null;
          }
        }
      })
      .catch(() => {});

    const unlistenTruncated = listen<{ limit: number; folder: string }>(
      "wav-scan-truncated",
      (ev) => {
        showToast(`Showing first ${ev.payload.limit} tracks from ${ev.payload.folder}.`);
      }
    );

    const unlistenPromise = listen<any>("dhwave-yt-event", (ev) => {
      const d = ev.payload;
      if (!d) return;

      if (d.type === "ready") {
        ytReadyRef.current = true;
        setYtApiFailed(false);
        sendToYtBridge({ cmd: "volume", volume: effVolRef.current });
        if (pendingYtIdRef.current) {
          sendToYtBridge({ cmd: "load", videoId: pendingYtIdRef.current });
          pendingYtIdRef.current = null;
        }
      } else if (d.type === "api_error") {
        ytReadyRef.current = false;
        setYtApiFailed(true);
        setIsPlaying(false);
        setIsBuffering(false);
        showToast("YouTube engine blocked or offline — Retry ya Local audio use karo.");
      } else if (d.type === "state" && activeSourceRef.current === "ytmusic") {
        if (d.state === 1) {
          if (ytErrTimerRef.current) {
            window.clearTimeout(ytErrTimerRef.current);
            ytErrTimerRef.current = null;
          }
          consecutiveErrRef.current = 0;
          setIsBuffering(false);
          setIsPlaying(true);
          if (pendingYtSeekRef.current > 2) {
            const seekTo = pendingYtSeekRef.current;
            pendingYtSeekRef.current = 0;
            sendToYtBridge({ cmd: "seek", time: seekTo });
            setCurrentTime(seekTo);
          }
        } else if (d.state === 3) {
          setIsBuffering(true);
        } else if (d.state === 2) {
          setIsBuffering(false);
          setIsPlaying(false);
          if (currentTrackRef.current && restoredUidRef.current !== currentTrackRef.current.uid) {
            saveLastPlayed(currentTrackRef.current, currentTimeRef.current);
          }
        } else if (d.state === 0) {
          setIsBuffering(false);
          if (Date.now() - lastAdvanceAtRef.current < 1800) return;
          lastAdvanceAtRef.current = Date.now();
          handleTrackEndedRef.current();
        }
      } else if (d.type === "progress" && activeSourceRef.current === "ytmusic") {
        if (Date.now() - trackLoadedAtRef.current < 850) return;
        const ct = Number(d.currentTime);
        const dur = Number(d.duration);
        if (!isFinite(ct) || ct < 0) return;
        setCurrentTime(ct);
        if (isFinite(dur) && dur > 0) setDuration(dur);

        const { a, b } = loopRef.current;
        if (a !== null && b !== null && b > a + 0.5 && ct >= b) {
          sendToYtBridge({ cmd: "seek", time: a });
          setCurrentTime(a);
        }
      } else if (d.type === "error" && activeSourceRef.current === "ytmusic") {
        consecutiveErrRef.current += 1;
        setIsBuffering(false);
        setIsPlaying(false);
        if (ytErrTimerRef.current) window.clearTimeout(ytErrTimerRef.current);
        if (consecutiveErrRef.current >= 3) {
          showToast(`Playback blocked (YT ${d.code}) — koi aur version try karo.`);
        } else {
          showToast(`Track restricted (YT ${d.code}) — skipping to next...`);
          ytErrTimerRef.current = window.setTimeout(() => {
            ytErrTimerRef.current = null;
            playNextRef.current();
          }, 900);
        }
      }
    });

    return () => {
      unlistenTruncated.then((fn) => fn()).catch(() => {});
      unlistenPromise.then((fn) => fn()).catch(() => {});
    };
  }, []);

  useEffect(() => {
    if (!currentTrack) return;
    if (restoredUidRef.current === currentTrack.uid) {
      return;
    }
    const isResumingRestored = restoredUidRef.current === "__resuming__";
    const resumeAt = isResumingRestored ? pendingRestoreSeekRef.current : 0;
    restoredUidRef.current = null;
    pendingRestoreSeekRef.current = 0;
    pendingYtSeekRef.current = 0;

    let cancelled = false;
    if (ytErrTimerRef.current) {
      window.clearTimeout(ytErrTimerRef.current);
      ytErrTimerRef.current = null;
    }
    trackLoadedAtRef.current = Date.now();
    setCurrentTime(resumeAt > 0 ? resumeAt : 0);
    setDuration(0);
    setIsBuffering(false);
    setLoopA(null);
    setLoopB(null);
    setBookmarks(loadBookmarks(getTrackKey(currentTrack)));
    saveLastPlayed(currentTrack, resumeAt);

    recordListeningTick(
      {
        key: getTrackKey(currentTrack),
        title: currentTrack.title,
        artist: currentTrack.artist,
        thumbnail: currentTrack.thumbnail,
      },
      0,
      true
    );
    if (viewRef.current === "wrapped") setWrapped(loadWrapped());

    const handoff =
      pendingCrossfadeHandoffRef.current?.uid === currentTrack.uid
        ? pendingCrossfadeHandoffRef.current
        : null;
    pendingCrossfadeHandoffRef.current = null;
    preloadedTargetRef.current = null;
    nextAutoIdxRef.current = null;

    const startLocalAudio = (streamUrl: string) => {
      if (cancelled) return;
      pendingYtIdRef.current = null;
      const effVol01 = Math.max(0, Math.min(1, effVolRef.current / 100));

      if (handoff && handoff.fromSource === "local") {
        // Local/Offline -> Local/Offline: True overlapping dual-deck WebAudio crossfade
        stopLocalFadeOutTimer();
        const outIdx = activeLocalDeckRef.current;
        const inIdx: 0 | 1 = outIdx === 0 ? 1 : 0;
        const outAudio = getLocalDeckEl(outIdx);
        const inAudio = getLocalDeckEl(inIdx);
        activeLocalDeckRef.current = inIdx;

        if (outAudio) audioEngine.attachLocalDeck(outIdx, outAudio);
        if (inAudio) audioEngine.attachLocalDeck(inIdx, inAudio);
        audioEngine.resume();

        if (outAudio && !outAudio.paused) {
          audioEngine.rampDeckGain(outIdx, 1, 0, handoff.durationSec, "out");
          localFadeOutTimerRef.current = window.setTimeout(() => {
            localFadeOutTimerRef.current = null;
            outAudio.pause();
            audioEngine.setDeckGainImmediate(outIdx, 0);
          }, Math.round(handoff.durationSec * 1000) + 150);
        }

        if (inAudio) {
          if (inAudio.src !== streamUrl) {
            inAudio.src = streamUrl;
          }
          try { inAudio.currentTime = 0; } catch {}
          inAudio.volume = effVol01;
          audioEngine.setDeckGainImmediate(inIdx, 0);
          inAudio
            .play()
            .then(() => {
              if (!cancelled) {
                consecutiveErrRef.current = 0;
                setIsPlaying(true);
                audioEngine.rampDeckGain(inIdx, 0, 1, handoff.durationSec, "in");
              }
            })
            .catch(() => {
              if (!cancelled) setIsPlaying(false);
            });
        }
        return;
      }

      if (handoff && handoff.fromSource === "yt") {
        // YT -> Local/Offline: Smooth cross-source overlap
        sendToYtBridge({ cmd: "fadeout", duration: handoff.durationSec });
        stopLocalFadeOutTimer();
        const deckIdx = activeLocalDeckRef.current;
        const otherIdx: 0 | 1 = deckIdx === 0 ? 1 : 0;
        const audio = getLocalDeckEl(deckIdx);
        getLocalDeckEl(otherIdx)?.pause();
        audioEngine.setDeckGainImmediate(otherIdx, 0);
        if (audio) {
          audioEngine.attachLocalDeck(deckIdx, audio);
          audioEngine.resume();
          if (audio.src !== streamUrl) audio.src = streamUrl;
          try { audio.currentTime = 0; } catch {}
          audio.volume = effVol01;
          audioEngine.setDeckGainImmediate(deckIdx, 0);
          audio
            .play()
            .then(() => {
              if (!cancelled) {
                consecutiveErrRef.current = 0;
                setIsPlaying(true);
                audioEngine.rampDeckGain(deckIdx, 0, 1, handoff.durationSec, "in");
              }
            })
            .catch(() => {
              if (!cancelled) setIsPlaying(false);
            });
        }
        return;
      }

      // Standard manual switch to Local/Offline (instant full volume, release YT Now Playing)
      sendToYtBridge({ cmd: "stop" });
      stopLocalFadeOutTimer();
      const deckIdx = activeLocalDeckRef.current;
      const otherIdx: 0 | 1 = deckIdx === 0 ? 1 : 0;
      getLocalDeckEl(otherIdx)?.pause();
      audioEngine.setDeckGainImmediate(otherIdx, 0);

      const audio = getLocalDeckEl(deckIdx);
      if (audio) {
        audioEngine.attachLocalDeck(deckIdx, audio);
        audioEngine.resume();
        audioEngine.setDeckGainImmediate(deckIdx, 1);
        audio.src = streamUrl;
        if (resumeAt > 2) {
          audio.addEventListener(
            "loadedmetadata",
            () => {
              if (!cancelled && audio.duration > resumeAt) {
                audio.currentTime = resumeAt;
              }
            },
            { once: true }
          );
        }
        audio.volume = effVol01;
        audio
          .play()
          .then(() => {
            if (!cancelled) {
              consecutiveErrRef.current = 0;
              setIsPlaying(true);
            }
          })
          .catch(() => {
            if (!cancelled) setIsPlaying(false);
          });
      }
    };

    const offlineHit =
      currentTrack.source === "ytmusic" && currentTrack.ytId
        ? offlineTracksRef.current.find((o) => o.yt_id === currentTrack.ytId)
        : undefined;
    const localStreamUrl =
      currentTrack.source === "local"
        ? currentTrack.localUrl
        : offlineHit?.stream_url;

    crossfadeLockRef.current = null;
    if (localStreamUrl) {
      startLocalAudio(localStreamUrl);
    } else if (currentTrack.source === "local" && currentTrack.localPath) {
      invoke<ResolvedLocalUrls[]>("resolve_local_paths", { paths: [currentTrack.localPath] })
        .then((res) => {
          if (cancelled) return;
          const hit = res[0];
          if (!hit) {
            showToast(`Local file not found: ${currentTrack.title}`);
            setIsPlaying(false);
            return;
          }
          setQueue((prev) =>
            prev.map((t) =>
              t.uid === currentTrack.uid
                ? {
                    ...t,
                    localUrl: hit.stream_url,
                    thumbnail: hit.cover_url || t.thumbnail,
                    dataThumbnail: hit.cover_url || t.dataThumbnail,
                  }
                : t
            )
          );
          startLocalAudio(hit.stream_url);
        })
        .catch(() => {
          if (!cancelled) {
            showToast(`Could not open local file: ${currentTrack.title}`);
            setIsPlaying(false);
          }
        });
    } else if (currentTrack.source === "ytmusic" && currentTrack.ytId) {
      pendingYtSeekRef.current = resumeAt > 2 ? resumeAt : 0;
      if (handoff && handoff.fromSource === "yt" && ytReadyRef.current) {
        // YT -> YT: True overlapping dual-deck crossfade inside yt-engine
        stopAllLocalDecks();
        sendToYtBridge({
          cmd: "crossfade",
          videoId: currentTrack.ytId,
          duration: handoff.durationSec,
        });
      } else if (handoff && handoff.fromSource === "local" && ytReadyRef.current) {
        // Local/Offline -> YT: Smooth cross-source overlap
        stopLocalFadeOutTimer();
        const outIdx = activeLocalDeckRef.current;
        const outAudio = getLocalDeckEl(outIdx);
        const otherIdx: 0 | 1 = outIdx === 0 ? 1 : 0;
        getLocalDeckEl(otherIdx)?.pause();
        if (outAudio && !outAudio.paused) {
          audioEngine.attachLocalDeck(outIdx, outAudio);
          audioEngine.rampDeckGain(outIdx, 1, 0, handoff.durationSec, "out");
          localFadeOutTimerRef.current = window.setTimeout(() => {
            localFadeOutTimerRef.current = null;
            outAudio.pause();
            audioEngine.setDeckGainImmediate(outIdx, 0);
          }, Math.round(handoff.durationSec * 1000) + 150);
        }
        sendToYtBridge({
          cmd: "fadein",
          videoId: currentTrack.ytId,
          duration: handoff.durationSec,
        });
      } else {
        // Standard manual switch to YT (instant full volume, no dip)
        stopAllLocalDecks();
        if (ytReadyRef.current) {
          sendToYtBridge({ cmd: "load", videoId: currentTrack.ytId });
        } else {
          pendingYtIdRef.current = currentTrack.ytId;
          if (ytApiFailed) {
            showToast("YouTube engine offline — retry karo ya Offline Vault use karo.");
          }
        }
      }
    }

    return () => {
      cancelled = true;
    };
  }, [currentTrack?.uid, restorePlayNonce]);

  useEffect(() => {
    if (!isPlaying || !currentTrack) return;
    const id = setInterval(() => {
      if (isBufferingRef.current) return;
      saveLastPlayed(currentTrack, currentTimeRef.current);
      recordListeningTick(
        {
          key: getTrackKey(currentTrack),
          title: currentTrack.title,
          artist: currentTrack.artist,
          thumbnail: currentTrack.thumbnail,
        },
        5
      );
      if (viewRef.current === "wrapped") setWrapped(loadWrapped());
    }, 5000);
    return () => clearInterval(id);
  }, [isPlaying, currentTrack?.uid]);

  useEffect(() => {
    let cancelled = false;
    async function loadLyrics() {
      if (!currentTrack) {
        setLyrics(null);
        return;
      }
      // Check if user manually saved an exact lyric pick for this song
      try {
        const savedRaw = localStorage.getItem("dhwave_lyric_overrides_v1");
        if (savedRaw) {
          const map = JSON.parse(savedRaw);
          const hit = map[getTrackKey(currentTrack)];
          if (hit) {
            setLyrics(hit);
            setLoadingLyrics(false);
            return;
          }
        }
      } catch {}

      setLoadingLyrics(true);
      setLyrics(null);
      try {
        const res = await invoke<LyricsApiResult>("fetch_lyrics", {
          title: currentTrack.title,
          artist: currentTrack.artist,
          album: currentTrack.album || "",
          duration: durationTextToSec(currentTrack.durationText),
          videoId: currentTrack.ytId ?? null,
        });
        if (!cancelled) {
          setLyrics(
            parseLyrics(res.synced_lyrics, res.plain_lyrics, res.source)
          );
        }
      } catch {
        if (!cancelled) setLyrics(null);
      } finally {
        if (!cancelled) setLoadingLyrics(false);
      }
    }
    loadLyrics();
    return () => {
      cancelled = true;
    };
  }, [currentTrack?.uid]);

  useEffect(() => {
    let cancelled = false;
    async function syncColors() {
      if (!currentTrack?.thumbnail) {
        setPalette(DEFAULT_PALETTE);
        return;
      }
      try {
        let imgSrc = currentTrack.dataThumbnail;
        if (!imgSrc && currentTrack.thumbnail.startsWith("http") && !currentTrack.thumbnail.startsWith("http://127.0.0.1")) {
          imgSrc = await invoke<string>("fetch_image_data_url", {
            url: currentTrack.thumbnail,
          });
          if (!cancelled && imgSrc) {
            setQueue((prev) =>
              prev.map((t) =>
                t.uid === currentTrack.uid
                  ? { ...t, dataThumbnail: imgSrc }
                  : t.dataThumbnail
                  ? { ...t, dataThumbnail: undefined }
                  : t
              )
            );
          }
        }
        const extracted = await extractPaletteFromImage(
          imgSrc || currentTrack.thumbnail
        );
        if (!cancelled) setPalette(extracted);
      } catch {
        if (!cancelled) setPalette(DEFAULT_PALETTE);
      }
    }
    syncColors();
    return () => {
      cancelled = true;
    };
  }, [currentTrack?.uid]);

  useEffect(() => {
    const effVol = muted ? 0 : volume;
    audioEngine.setMasterMuted(muted || volume === 0);
    if (audioRef.current) audioRef.current.volume = effVol / 100;
    if (audioRefB.current) audioRefB.current.volume = effVol / 100;
    if (ytReadyRef.current) {
      sendToYtBridge({ cmd: "volume", volume: effVol });
    }
  }, [volume, muted]);

  // WAV_LOCAL_MEDIA_SESSION: Clean OS Now Playing card for Local/Offline tracks (yields when YT is active)
  useEffect(() => {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
    const ms = navigator.mediaSession;
    if (!currentTrack || !usesLocalAudio) {
      try {
        ms.metadata = null;
        ms.playbackState = "none";
      } catch {}
      return;
    }

    try {
      const art = currentTrack.dataThumbnail || currentTrack.thumbnail;
      if (typeof MediaMetadata !== "undefined") {
        ms.metadata = new MediaMetadata({
          title: currentTrack.title || "Wav",
          artist: currentTrack.artist || "",
          album: currentTrack.album || "",
          artwork: art ? [{ src: art }] : [],
        });
      }
      ms.playbackState = isPlaying ? "playing" : "paused";
      ms.setActionHandler("play", () => setPlaybackRef.current(true));
      ms.setActionHandler("pause", () => setPlaybackRef.current(false));
      ms.setActionHandler("nexttrack", () => playNextRef.current());
      ms.setActionHandler("previoustrack", () => playPrevRef.current());
      ms.setActionHandler("seekto", (d) => {
        if (d && typeof d.seekTime === "number" && isFinite(d.seekTime)) {
          handleSeekRef.current(d.seekTime);
        }
      });
      ms.setActionHandler("seekforward", null);
      ms.setActionHandler("seekbackward", null);
      if (ms.setPositionState && isFinite(duration) && duration > 1) {
        ms.setPositionState({
          duration,
          playbackRate: 1,
          position: Math.max(0, Math.min(duration, currentTime)),
        });
      }
    } catch {}
  }, [
    currentTrack?.uid,
    currentTrack?.title,
    currentTrack?.artist,
    currentTrack?.album,
    currentTrack?.thumbnail,
    currentTrack?.dataThumbnail,
    usesLocalAudio,
    isPlaying,
    Math.floor(duration),
    Math.floor(currentTime / 4),
  ]);

  const setPlaybackExplicit = (shouldPlay: boolean) => {
    if (!currentTrack) return;
    audioEngine.resume();
    if (restoredUidRef.current === currentTrack.uid) {
      if (!shouldPlay) return;
      restoredUidRef.current = "__resuming__";
      setRestorePlayNonce((n) => n + 1);
      return;
    }
    const activeLocal = getActiveLocalAudio();
    if (usesLocalAudio && activeLocal) {
      if (shouldPlay) {
        audioEngine.setDeckGainImmediate(activeLocalDeckRef.current, 1);
        activeLocal.play().catch(() => {});
        setIsPlaying(true);
      } else {
        stopAllLocalDecks();
        sendToYtBridge({ cmd: "pause" });
        setIsPlaying(false);
      }
    } else if (ytReadyRef.current) {
      if (!shouldPlay) stopAllLocalDecks();
      sendToYtBridge({ cmd: shouldPlay ? "play" : "pause" });
      setIsPlaying(shouldPlay);
    }
  };

  const togglePlay = () => {
    if (!currentTrack) return;
    audioEngine.resume();
    if (restoredUidRef.current === currentTrack.uid) {
      restoredUidRef.current = "__resuming__";
      setRestorePlayNonce((n) => n + 1);
      return;
    }
    const activeLocal = getActiveLocalAudio();
    if (usesLocalAudio && activeLocal) {
      if (activeLocal.paused) {
        audioEngine.setDeckGainImmediate(activeLocalDeckRef.current, 1);
        activeLocal.play().catch(() => {});
        setIsPlaying(true);
      } else {
        stopAllLocalDecks();
        sendToYtBridge({ cmd: "pause" });
        setIsPlaying(false);
      }
    } else if (ytReadyRef.current) {
      if (isPlaying) stopAllLocalDecks();
      sendToYtBridge({ cmd: isPlaying ? "pause" : "play" });
    }
  };

  const pickRandomNextIndex = (cur: number, len: number): number => {
    if (len <= 1) return cur;
    let next = cur;
    for (let i = 0; i < 6 && next === cur; i++) {
      next = Math.floor(Math.random() * len);
    }
    if (next === cur) next = (cur + 1) % len;
    return next;
  };

  const playNext = () => {
    const q = queueRef.current;
    if (q.length === 0) return;
    consecutiveErrRef.current = 0;
    setCurrentIndex((prev) => {
      if (shuffleRef.current && q.length > 1) {
        return pickRandomNextIndex(prev, q.length);
      }
      return (prev + 1) % q.length;
    });
  };

  const handleTrackEnded = () => {
    const q = queueRef.current;
    if (q.length === 0) return;
    const mode = repeatModeRef.current;
    if (mode === "one") {
      crossfadeLockRef.current = null;
      handleSeek(0);
      setPlaybackExplicit(true);
      return;
    }
    if (shuffleRef.current && q.length > 1) {
      setCurrentIndex((prev) => pickRandomNextIndex(prev, q.length));
      return;
    }
    const idx = currentIndexRef.current;
    if (idx + 1 < q.length) {
      setCurrentIndex(idx + 1);
    } else if (mode === "all") {
      setCurrentIndex(0);
    } else {
      setIsPlaying(false);
    }
  };

  const playPrev = () => {
    const q = queueRef.current;
    if (q.length === 0) return;
    consecutiveErrRef.current = 0;
    if (currentTime > 4) {
      handleSeek(0);
      return;
    }
    setCurrentIndex((prev) => (prev - 1 + q.length) % q.length);
  };

  const toggleShuffle = () => {
    const next = !shuffleRef.current;
    setShuffle(next);
    showToast(next ? "Shuffle On" : "Shuffle Off");
  };

  const cycleRepeatMode = () => {
    const cur = repeatModeRef.current;
    const next = cur === "off" ? "all" : cur === "all" ? "one" : "off";
    setRepeatMode(next);
    showToast(
      next === "one"
        ? "Repeat One"
        : next === "all"
        ? "Repeat Queue"
        : "Repeat Off"
    );
  };

  useEffect(() => {
    playNextRef.current = playNext;
    handleTrackEndedRef.current = handleTrackEnded;
    playPrevRef.current = playPrev;
    togglePlayRef.current = togglePlay;
    setPlaybackRef.current = setPlaybackExplicit;
    handleSeekRef.current = handleSeek;
    toggleShuffleRef.current = toggleShuffle;
    cycleRepeatModeRef.current = cycleRepeatMode;
  });

  // Hydrate saved audio preferences once on mount
  useEffect(() => {
    try {
      const sv = localStorage.getItem("wav_volume_v1");
      if (sv !== null) {
        const n = Number(sv);
        if (isFinite(n) && n >= 0 && n <= 100) setVolume(n);
      }
      const sp = localStorage.getItem("wav_eq_preset_v1");
      if (sp && sp !== "flat" && sp !== "custom") {
        handleSelectPreset(sp);
      }
      const sr = localStorage.getItem("wav_reverb_v1");
      if (sr === "room" || sr === "hall" || sr === "cathedral") {
        handleChangeReverb(sr);
      }
    } catch {}
    window.setTimeout(() => {
      prefsHydratedRef.current = true;
    }, 0);
  }, []);

  // Persist native & audio preferences
  useEffect(() => {
    try {
      localStorage.setItem("wav_discord_enabled_v1", discordEnabled ? "1" : "0");
      localStorage.setItem("wav_discord_client_id_v1", discordClientId);
      localStorage.setItem("wav_crossfade_enabled_v1", crossfadeEnabled ? "1" : "0");
      localStorage.setItem("wav_crossfade_sec_v1", String(crossfadeSec));
      localStorage.setItem("wav_jam_name_v1", jamUserName);
      localStorage.setItem("wav_vinyl_v1", vinylMode ? "1" : "0");
      localStorage.setItem("wav_shuffle_v1", shuffle ? "1" : "0");
      localStorage.setItem("wav_repeat_v1", repeatMode);
      if (prefsHydratedRef.current) {
        localStorage.setItem("wav_volume_v1", String(volume));
        localStorage.setItem("wav_eq_preset_v1", activePreset);
        localStorage.setItem("wav_reverb_v1", reverb);
      }
    } catch {}
  }, [
    discordEnabled,
    discordClientId,
    crossfadeEnabled,
    crossfadeSec,
    jamUserName,
    vinylMode,
    shuffle,
    repeatMode,
    volume,
    activePreset,
    reverb,
  ]);

  // Startup: load offline cache + silent update check
  const refreshOfflineTracks = () => {
    invoke<OfflineTrackEntry[]>("list_offline_tracks")
      .then(setOfflineTracks)
      .catch(() => {});
  };

  useEffect(() => {
    refreshOfflineTracks();
    invoke<UpdateInfo>("check_for_update")
      .then((info) => setUpdateInfo(info))
      .catch(() => {});
  }, []);

  // OS Media Keys + AirPods + Tray listeners
  useEffect(() => {
    const unlistenCtrl = listen<string>("dhwave-control", (e) => {
      if (e.payload === "toggle") togglePlayRef.current();
      else if (e.payload === "play") setPlaybackRef.current(true);
      else if (e.payload === "pause") setPlaybackRef.current(false);
      else if (e.payload === "next") playNextRef.current();
      else if (e.payload === "prev") playPrevRef.current();
    });
    const unlistenSeek = listen<number>("wav-media-seek", (e) => {
      if (typeof e.payload === "number" && isFinite(e.payload)) {
        handleSeekRef.current(e.payload);
      }
    });
    return () => {
      unlistenCtrl.then((fn) => fn()).catch(() => {});
      unlistenSeek.then((fn) => fn()).catch(() => {});
    };
  }, []);

  // Unified Pro Keyboard Shortcuts (Cmd/Ctrl+K, /, Space, Arrows, M, S, R, D, P)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping = Boolean(
        target &&
          (target.tagName === "INPUT" ||
            target.tagName === "TEXTAREA" ||
            target.tagName === "SELECT" ||
            target.isContentEditable)
      );

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        const input = document.querySelector<HTMLInputElement>("header input");
        if (input) {
          input.focus();
          input.select();
        }
        return;
      }

      if (isTyping || modalsOpenRef.current || e.metaKey || e.ctrlKey || e.altKey) return;

      const lower = e.key.toLowerCase();
      if (e.code === "Space") {
        e.preventDefault();
        if (!e.repeat) togglePlayRef.current();
      } else if (e.key === "/") {
        e.preventDefault();
        const input = document.querySelector<HTMLInputElement>("header input");
        input?.focus();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        if (e.shiftKey) {
          if (!e.repeat) playNextRef.current();
        } else {
          const { currentTime: ct, duration: dur } = playbackMetaRef.current;
          handleSeekRef.current(dur > 0 ? Math.min(dur - 0.5, ct + 5) : ct + 5);
        }
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        if (e.shiftKey) {
          if (!e.repeat) playPrevRef.current();
        } else {
          const { currentTime: ct } = playbackMetaRef.current;
          handleSeekRef.current(Math.max(0, ct - 5));
        }
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setMuted(false);
        setVolume((v) => Math.min(100, v + 5));
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setMuted(false);
        setVolume((v) => Math.max(0, v - 5));
      } else if (lower === "m" && !e.repeat) {
        setMuted((m) => !m);
      } else if (lower === "s" && !e.repeat) {
        toggleShuffleRef.current();
      } else if (lower === "r" && !e.repeat) {
        cycleRepeatModeRef.current();
      } else if (lower === "d" && !e.repeat) {
        setDeskMode((prev) => !prev);
      } else if (lower === "l" && !e.repeat) {
        if (viewRef.current !== "player") {
          setView("player");
          setPlayerSideTab("lyrics");
        } else {
          setPlayerSideTab((prev) => (prev === "lyrics" ? "none" : "lyrics"));
        }
      } else if (lower === "q" && !e.repeat) {
        if (viewRef.current !== "player") {
          setView("player");
          setPlayerSideTab("queue");
        } else {
          setPlayerSideTab((prev) => (prev === "queue" ? "none" : "queue"));
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Native OS Drag-and-Drop (drop audio files/folders from Finder or Explorer)
  useEffect(() => {
    const unEnter = listen("tauri://drag-enter", () => setDragFileHover(true));
    const unLeave = listen("tauri://drag-leave", () => setDragFileHover(false));
    const unDrop = listen<{ paths?: string[] }>("tauri://drag-drop", async (ev) => {
      setDragFileHover(false);
      const paths = ev.payload?.paths;
      if (!Array.isArray(paths) || paths.length === 0) return;
      try {
        const tracks = await invoke<ScannedLocalTrack[]>("inspect_audio_files", { paths });
        if (tracks.length === 0) {
          showToast("No supported audio files found (FLAC/MP3/WAV/M4A).");
          return;
        }
        handlePlayLocalScannedList(tracks, 0);
        showToast(`Playing ${tracks.length} local ${tracks.length === 1 ? "track" : "tracks"}!`);
      } catch (err) {
        showToast(`Drop error: ${String(err)}`);
      }
    });
    return () => {
      unEnter.then((fn) => fn()).catch(() => {});
      unLeave.then((fn) => fn()).catch(() => {});
      unDrop.then((fn) => fn()).catch(() => {});
    };
  }, []);

  // Sync OS Control Center / Lock Screen / Menu Bar Tray
  useEffect(() => {
    invoke("update_os_media", {
      payload: {
        title: currentTrack?.title || "",
        artist: currentTrack?.artist || "",
        album: currentTrack?.album || "Wav",
        cover_url: currentTrack?.thumbnail || null,
        duration: duration || 0,
        position: currentTime || 0,
        is_playing: isPlaying,
      },
    }).catch(() => {});
  }, [currentTrack?.uid, isPlaying, Math.floor(duration), Math.floor(currentTime / 4)]);

  // Sync Discord Rich Presence
  useEffect(() => {
    if (!discordEnabled || !discordClientId.trim() || !currentTrack) {
      invoke("clear_discord_rpc").catch(() => {});
      return;
    }
    invoke("update_discord_rpc", {
      payload: {
        client_id: discordClientId.trim(),
        enabled: discordEnabled,
        title: currentTrack.title,
        artist: currentTrack.artist,
        album: currentTrack.album || "Wav Desktop Player",
        cover_url: currentTrack.thumbnail || null,
        duration: duration || 0,
        position: currentTime || 0,
        is_playing: isPlaying,
      },
    }).catch(() => {});
  }, [discordEnabled, discordClientId, currentTrack?.uid, isPlaying, Math.floor(duration), Math.floor(currentTime / 10)]);

  // True Dual-Deck Overlapping Crossfade (Pre-buffer standby deck -> Equal-Power Overlap)
  useEffect(() => {
    if (!crossfadeEnabled || !currentTrack || !isPlaying || isBuffering) return;
    const validDuration = isFinite(duration) && duration > 0;
    if (!validDuration || duration <= crossfadeSec + 6) return;
    if (queue.length <= 1 || loopA !== null || repeatMode === "one") return;
    if (Date.now() - trackLoadedAtRef.current < 1500) return;

    const remaining = duration - currentTime;
    if (remaining <= 0.2 || remaining > crossfadeSec + 9) return;

    // Resolve deterministic next track index so preload and overlap match 100%
    let nextIdx = -1;
    if (shuffle && queue.length > 1) {
      if (
        nextAutoIdxRef.current &&
        nextAutoIdxRef.current.forUid === currentTrack.uid &&
        nextAutoIdxRef.current.nextIdx >= 0 &&
        nextAutoIdxRef.current.nextIdx < queue.length &&
        nextAutoIdxRef.current.nextIdx !== currentIndex
      ) {
        nextIdx = nextAutoIdxRef.current.nextIdx;
      } else {
        nextIdx = pickRandomNextIndex(currentIndex, queue.length);
        nextAutoIdxRef.current = { forUid: currentTrack.uid, nextIdx };
      }
    } else if (currentIndex + 1 < queue.length) {
      nextIdx = currentIndex + 1;
    } else if (repeatMode === "all") {
      nextIdx = 0;
    }

    if (nextIdx < 0 || nextIdx === currentIndex) return;
    const nextTrack = queue[nextIdx];
    if (!nextTrack) return;

    // Phase 1: Silently pre-buffer incoming track ~8s before crossfade starts
    const preloadKey = `${currentTrack.uid}::${nextTrack.uid}`;
    if (preloadedTargetRef.current !== preloadKey && remaining <= crossfadeSec + 8.5) {
      preloadedTargetRef.current = preloadKey;
      const nextOffline =
        nextTrack.source === "ytmusic" && nextTrack.ytId
          ? offlineTracksRef.current.find((o) => o.yt_id === nextTrack.ytId)
          : undefined;
      const nextLocalUrl =
        nextTrack.source === "local" ? nextTrack.localUrl : nextOffline?.stream_url;

      if (nextLocalUrl) {
        const standbyIdx: 0 | 1 = usesLocalAudio
          ? (activeLocalDeckRef.current === 0 ? 1 : 0)
          : activeLocalDeckRef.current;
        const standbyEl = getLocalDeckEl(standbyIdx);
        if (standbyEl && standbyEl.paused) {
          audioEngine.attachLocalDeck(standbyIdx, standbyEl);
          audioEngine.setDeckGainImmediate(standbyIdx, 0);
          standbyEl.preload = "auto";
          if (standbyEl.src !== nextLocalUrl) {
            standbyEl.src = nextLocalUrl;
            standbyEl.load();
          }
        }
      } else if (nextTrack.source === "local" && nextTrack.localPath) {
        invoke<ResolvedLocalUrls[]>("resolve_local_paths", { paths: [nextTrack.localPath] })
          .then((res) => {
            const hit = res[0];
            if (!hit) return;
            setQueue((prev) =>
              prev.map((t) =>
                t.uid === nextTrack.uid
                  ? {
                      ...t,
                      localUrl: hit.stream_url,
                      thumbnail: hit.cover_url || t.thumbnail,
                      dataThumbnail: hit.cover_url || t.dataThumbnail,
                    }
                  : t
              )
            );
          })
          .catch(() => {});
      } else if (nextTrack.source === "ytmusic" && nextTrack.ytId && ytReadyRef.current) {
        sendToYtBridge({ cmd: "preload", videoId: nextTrack.ytId });
      }
    }

    // Phase 2: Trigger seamless overlapping crossfade right at crossfadeSec remaining
    if (remaining <= crossfadeSec && crossfadeLockRef.current !== currentTrack.uid) {
      crossfadeLockRef.current = currentTrack.uid;
      lastAdvanceAtRef.current = Date.now();
      const fadeDur = Math.max(1.5, Math.min(crossfadeSec, remaining - 0.15));
      pendingCrossfadeHandoffRef.current = {
        uid: nextTrack.uid,
        fromSource: usesLocalAudio ? "local" : "yt",
        durationSec: fadeDur,
      };
      setCurrentIndex(nextIdx);
    }
  }, [
    currentTime,
    duration,
    isPlaying,
    isBuffering,
    crossfadeEnabled,
    crossfadeSec,
    queue,
    loopA,
    repeatMode,
    shuffle,
    currentIndex,
    currentTrack?.uid,
    usesLocalAudio,
  ]);

  // Offline Cache handlers
  const handleCacheTrackOffline = async (track: Track) => {
    if (track.source !== "ytmusic" || !track.ytId) return;
    if (offlineTracks.some((o) => o.yt_id === track.ytId)) {
      showToast("Already saved in Offline Vault!");
      return;
    }
    const targetYtId = track.ytId;
    setCachingYtIds((prev) => ({ ...prev, [targetYtId]: true }));
    showToast("Caching offline audio...");
    try {
      const saved = await invoke<OfflineTrackEntry>("cache_track_offline", {
        ytId: track.ytId,
        title: track.title,
        artist: track.artist,
        album: track.album || "",
        durationText: track.durationText || "",
        thumbnail: track.thumbnail || null,
      });
      setOfflineTracks((prev) => [saved, ...prev.filter((x) => x.yt_id !== saved.yt_id)]);
      showToast(`Saved offline (${saved.size_mb.toFixed(1)} MB)!`);
    } catch (e) {
      showToast(String(e));
    } finally {
      setCachingYtIds((prev) => {
        const next = { ...prev };
        delete next[targetYtId];
        return next;
      });
    }
  };

  const handleRemoveOfflineTrack = async (ytId: string) => {
    try {
      const target = offlineTracks.find((x) => x.yt_id === ytId);
      const isPlayingThisFile =
        currentTrack?.source === "local" &&
        currentTrack.ytId === ytId &&
        target &&
        currentTrack.localUrl === target.stream_url;
      if (isPlayingThisFile && audioRef.current) {
        audioRef.current.pause();
        audioRef.current.removeAttribute("src");
        audioRef.current.load();
        setIsPlaying(false);
      }
      await invoke("remove_offline_track", { ytId });
      setOfflineTracks((prev) => prev.filter((x) => x.yt_id !== ytId));
      showToast(
        isPlayingThisFile
          ? "Removed active offline file — playback paused"
          : "Removed from Offline Vault"
      );
    } catch (e) {
      showToast("Remove failed: " + String(e));
    }
  };

  const handlePlayLocalScannedList = (list: ScannedLocalTrack[], startIdx: number) => {
    const mapped: Track[] = list.map((t) => ({
      uid: `loc-${t.path}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      source: "local",
      localPath: t.path,
      localUrl: t.stream_url,
      format: t.format,
      title: t.title,
      artist: t.artist,
      album: t.album,
      durationText: t.duration_text,
      thumbnail: t.cover_data_url || undefined,
      dataThumbnail: t.cover_data_url || undefined,
    }));
    setQueue(mapped);
    setCurrentIndex(startIdx);
    setView("player");
  };

  const handlePlayOfflineList = (list: OfflineTrackEntry[], startIdx: number) => {
    const mapped: Track[] = list.map((t) => ({
      uid: `off-${t.yt_id}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      source: "local",
      ytId: t.yt_id,
      localPath: t.file_path,
      localUrl: t.stream_url,
      format: "OFFLINE",
      title: t.title,
      artist: t.artist,
      album: t.album,
      durationText: t.duration_text,
      thumbnail: t.thumbnail || undefined,
    }));
    setQueue(mapped);
    setCurrentIndex(startIdx);
    setView("player");
  };

  const handlePlayNextLocalScanned = (t: ScannedLocalTrack) => {
    playTrackNextInQueue({
      uid: `loc-${t.path}-${Date.now()}`,
      source: "local",
      localPath: t.path,
      localUrl: t.stream_url,
      format: t.format,
      title: t.title,
      artist: t.artist,
      album: t.album,
      durationText: t.duration_text,
      thumbnail: t.cover_data_url || undefined,
      dataThumbnail: t.cover_data_url || undefined,
    });
  };

  // Native Pointer Drag-and-Drop Queue Reordering (100% Tauri macOS/Windows safe)
  const startQueuePointerDrag = (
    e: { button: number; clientY: number; target: EventTarget | null },
    fromIdx: number
  ) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement | null)?.closest("button")) return;

    const startY = e.clientY;
    let dragging = false;
    let targetIdx = fromIdx;

    const onMove = (ev: PointerEvent) => {
      if (!dragging && Math.abs(ev.clientY - startY) < 6) return;
      if (!dragging) {
        dragging = true;
        suppressQueueClickRef.current = true;
        setDragQueueIdx(fromIdx);
        setDragOverQueueIdx(fromIdx);
        document.body.style.userSelect = "none";
      }

      const nodes = Array.from(
        document.querySelectorAll<HTMLElement>("[data-wav-queue-idx]")
      );
      if (nodes.length === 0) return;

      let hit = targetIdx;
      const firstRect = nodes[0].getBoundingClientRect();
      const lastRect = nodes[nodes.length - 1].getBoundingClientRect();

      if (ev.clientY < firstRect.top) {
        hit = Number(nodes[0].dataset.wavQueueIdx);
      } else if (ev.clientY > lastRect.bottom) {
        hit = Number(nodes[nodes.length - 1].dataset.wavQueueIdx);
      } else {
        for (const el of nodes) {
          const r = el.getBoundingClientRect();
          if (ev.clientY >= r.top && ev.clientY <= r.bottom) {
            hit = Number(el.dataset.wavQueueIdx);
            break;
          }
        }
      }

      if (!Number.isNaN(hit) && hit !== targetIdx) {
        targetIdx = hit;
        setDragOverQueueIdx(hit);
      }
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      document.body.style.userSelect = "";

      if (dragging) {
        const finalTo = targetIdx;
        if (finalTo !== fromIdx) {
          setQueue((prev) => {
            if (
              fromIdx < 0 ||
              fromIdx >= prev.length ||
              finalTo < 0 ||
              finalTo >= prev.length
            ) {
              return prev;
            }
            const next = [...prev];
            const [moved] = next.splice(fromIdx, 1);
            next.splice(finalTo, 0, moved);
            return next;
          });
          setCurrentIndex((cur) => {
            if (cur === fromIdx) return finalTo;
            if (fromIdx < cur && finalTo >= cur) return cur - 1;
            if (fromIdx > cur && finalTo <= cur) return cur + 1;
            return cur;
          });
        }
        setDragQueueIdx(null);
        setDragOverQueueIdx(null);
        if (suppressClickTimerRef.current) window.clearTimeout(suppressClickTimerRef.current);
        suppressClickTimerRef.current = window.setTimeout(() => {
          suppressQueueClickRef.current = false;
          suppressClickTimerRef.current = null;
        }, 80);
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  const handleClearQueue = () => {
    const keepUrl = currentTrack?.localUrl;
    for (const t of queueRef.current) {
      if (t.localUrl?.startsWith("blob:") && t.localUrl !== keepUrl) {
        try { URL.revokeObjectURL(t.localUrl); } catch {}
        blobUrlsRef.current.delete(t.localUrl);
      }
    }
    if (currentTrack) {
      setQueue([currentTrack]);
      setCurrentIndex(0);
      showToast("Cleared upcoming queue");
    } else {
      setQueue([]);
      setCurrentIndex(-1);
    }
  };

  const handleSaveQueueAsPlaylist = () => {
    if (queue.length === 0) return;
    const name = `Queue · ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
    const updated = createPlaylist(name, "Wav", queue.map(toPlaylistTrack));
    setPlaylists(updated);
    showToast(`Saved ${queue.length} songs to "${name}"`);
  };

  // Real-Time Jam Room (Rust-backed ntfy relay — CORS/WKWebView safe + heartbeat + replay)
  const jamTopicFromCode = (code: string) =>
    `wav_jam_${code.toLowerCase().replace(/[^a-z0-9_-]/g, "")}`;

  const syncJamPeersUI = () => {
    const now = Date.now();
    for (const [cid, p] of jamPeersMapRef.current.entries()) {
      if (now - p.lastSeen > 32000) {
        jamPeersMapRef.current.delete(cid);
      }
    }
    setJamPeers(
      Array.from(jamPeersMapRef.current.values()).map(({ clientId, name, role }) => ({
        clientId,
        name,
        role,
      }))
    );
  };

  const publishJamEvent = async (code: string, data: Record<string, any>) => {
    const sid = jamSessionRef.current;
    const topic = jamTopicFromCode(code);
    const payload = JSON.stringify({
      ...data,
      clientId: jamClientIdRef.current,
      sentAt: data.sentAt ?? Date.now(),
    });
    try {
      await invoke("jam_publish", { topic, payload });
      return;
    } catch (rustErr) {
      const rustStr = String(rustErr);
      if (rustStr.includes("429")) {
        if (jamSessionRef.current !== sid) return;
        setJamStatus("error");
        setJamError(rustStr);
        return;
      }
      const ac = new AbortController();
      const t = window.setTimeout(() => ac.abort(), 6000);
      try {
        const res = await fetch(`https://ntfy.sh/${topic}`, {
          method: "POST",
          headers: { "Content-Type": "text/plain; charset=utf-8" },
          body: payload,
          signal: ac.signal,
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
      } catch (webErr) {
        if (jamSessionRef.current !== sid) return;
        setJamStatus("error");
        setJamError(`Send failed (${rustStr} | Web: ${String(webErr)})`);
      } finally {
        window.clearTimeout(t);
      }
    }
  };

  const broadcastHostSync = (overrideCode?: string) => {
    const st = jamStateRef.current;
    const code = overrideCode || st.code;
    if (!code || !st.track || !st.track.ytId) return;
    publishJamEvent(code, {
      type: "sync",
      sender: st.userName || "Host",
      role: "host",
      track: {
        ytId: st.track.ytId,
        title: st.track.title,
        artist: st.track.artist,
        album: st.track.album || "",
        durationText: st.track.durationText || "",
        thumbnail: st.track.thumbnail || "",
      },
      isPlaying: st.playing,
      time: st.time,
      sentAt: Date.now(),
    });
  };

  const applyGuestSync = (msg: any, serverTimeSec = 0) => {
    if (!msg?.track?.ytId) return;
    setJamHostTrackTitle(msg.track.title || null);
    let lag = 0;
    if (msg.isPlaying) {
      const now = Date.now();
      if (serverTimeSec > 0 && jamLocalServerOffsetRef.current !== null) {
        const estNowServerMs = now + jamLocalServerOffsetRef.current;
        lag = (estNowServerMs - serverTimeSec * 1000) / 1000;
      } else {
        lag = (now - (msg.sentAt || now)) / 1000;
      }
      lag = Math.min(8, Math.max(0, lag));
    }
    const targetSec = Math.max(0, (Number(msg.time) || 0) + lag);
    const cur = jamStateRef.current.track;

    if (!cur || cur.ytId !== msg.track.ytId) {
      const syncedTrack: Track = {
        uid: `jam-${msg.track.ytId}-${Date.now()}`,
        source: "ytmusic",
        ytId: msg.track.ytId,
        title: msg.track.title,
        artist: msg.track.artist,
        album: msg.track.album,
        durationText: msg.track.durationText,
        thumbnail: msg.track.thumbnail,
      };
      jamPendingSyncRef.current = {
        ytId: msg.track.ytId,
        time: targetSec,
        isPlaying: Boolean(msg.isPlaying),
        attempts: 0,
      };
      setQueue([syncedTrack]);
      setCurrentIndex(0);
    } else {
      if (Math.abs(jamStateRef.current.time - targetSec) > 2.2) {
        handleSeekRef.current(targetSec);
      }
      if (jamStateRef.current.playing !== Boolean(msg.isPlaying)) {
        setPlaybackRef.current(Boolean(msg.isPlaying));
      }
    }
  };

  const stopJamPolling = () => {
    if (jamPollTimerRef.current !== null) {
      window.clearTimeout(jamPollTimerRef.current);
      jamPollTimerRef.current = null;
    }
  };

  const scheduleNextJamPoll = (cleanCode: string, sid: number, delayMs: number) => {
    stopJamPolling();
    if (jamSessionRef.current !== sid) return;
    jamPollTimerRef.current = window.setTimeout(() => {
      pollJamOnce(cleanCode, sid);
    }, delayMs);
  };

  const pollJamOnce = async (cleanCode: string, sid: number) => {
    if (jamSessionRef.current !== sid || jamPollInFlightSidRef.current === sid) return;
    jamPollInFlightSidRef.current = sid;
    let nextDelay = 2500;
    try {
      const since = jamLastIdRef.current || "10m";
      const topic = jamTopicFromCode(cleanCode);
      let items: { id: string; message: string; time: number }[] = [];
      try {
        items = await invoke("jam_poll", { topic, since });
      } catch (rustErr) {
        const rustStr = String(rustErr);
        if (rustStr.includes("429")) {
          throw new Error(rustStr);
        }
        const ac = new AbortController();
        const t = window.setTimeout(() => ac.abort(), 6000);
        try {
          const res = await fetch(
            `https://ntfy.sh/${topic}/json?poll=1&since=${encodeURIComponent(since)}`,
            { signal: ac.signal }
          );
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const text = await res.text();
          for (const line of text.split("\n")) {
            const trimmed = line.trim();
            if (!trimmed) continue;
            try {
              const v = JSON.parse(trimmed);
              if (v.event === "message" && v.id && v.message) {
                items.push({ id: v.id, message: v.message, time: v.time || 0 });
              }
            } catch {}
          }
        } catch (webErr) {
          throw new Error(`Rust: ${rustStr} | Web: ${String(webErr)}`);
        } finally {
          window.clearTimeout(t);
        }
      }

      if (jamSessionRef.current !== sid) return;
      jamBackoffMsRef.current = 2500;
      setJamStatus("connected");
      setJamError(null);

      let latestSync: { msg: any; serverTime: number } | null = null;
      let peersChanged = false;

      for (const item of items) {
        if (item.time > 0) {
          jamLocalServerOffsetRef.current = item.time * 1000 - Date.now();
        }
        jamLastIdRef.current = item.id;
        if (jamSeenIdsRef.current.has(item.id)) continue;
        jamSeenIdsRef.current.add(item.id);
        if (jamSeenIdsRef.current.size > 300) {
          const iter = jamSeenIdsRef.current.values();
          for (let i = 0; i < 100; i++) {
            const oldest = iter.next().value;
            if (oldest !== undefined) jamSeenIdsRef.current.delete(oldest);
            else break;
          }
        }

        try {
          const msg = JSON.parse(item.message);
          if (!msg || !msg.clientId || msg.clientId === jamClientIdRef.current) continue;

          if (msg.type === "leave") {
            jamPeersMapRef.current.delete(msg.clientId);
            peersChanged = true;
            setJamMessages((m) => [
              ...m.slice(-40),
              { id: item.id, sender: "System", text: `${msg.sender || "Someone"} left the room`, ts: Date.now() },
            ]);
            continue;
          }

          const peerRole: "host" | "guest" = msg.role === "host" ? "host" : "guest";
          jamPeersMapRef.current.set(msg.clientId, {
            clientId: msg.clientId,
            name: msg.sender || "Listener",
            role: peerRole,
            lastSeen: Date.now(),
          });
          peersChanged = true;

          if (msg.type === "join") {
            if (Date.now() - (msg.sentAt || Date.now()) < 60000) {
              setJamMessages((m) => [
                ...m.slice(-40),
                { id: item.id, sender: "System", text: `${msg.sender || "Listener"} joined the Jam Room`, ts: Date.now() },
              ]);
            }
            if (jamStateRef.current.role === "host") {
              if (jamStateRef.current.track?.ytId) {
                broadcastHostSync(cleanCode);
              } else {
                publishJamEvent(cleanCode, {
                  type: "ping",
                  sender: jamStateRef.current.userName || "Host",
                  role: "host",
                });
              }
            }
          } else if (msg.type === "chat" && msg.text) {
            setJamMessages((m) => [
              ...m.slice(-40),
              { id: item.id, sender: msg.sender || "Friend", text: String(msg.text), ts: Date.now() },
            ]);
          } else if (msg.type === "sync" && jamStateRef.current.role === "guest") {
            latestSync = { msg, serverTime: item.time || 0 };
          }
        } catch {}
      }

      if (peersChanged) syncJamPeersUI();
      if (latestSync && Date.now() - (latestSync.msg.sentAt || Date.now()) < 180000) {
        applyGuestSync(latestSync.msg, latestSync.serverTime);
      }
    } catch (err) {
      if (jamSessionRef.current !== sid) return;
      const errStr = String(err);
      const is429 = errStr.includes("429");
      jamBackoffMsRef.current = Math.min(30000, is429 ? Math.max(8000, jamBackoffMsRef.current * 2) : jamBackoffMsRef.current * 2);
      nextDelay = jamBackoffMsRef.current;
      setJamStatus("error");
      setJamError(errStr);
    } finally {
      if (jamPollInFlightSidRef.current === sid) {
        jamPollInFlightSidRef.current = null;
      }
      if (jamSessionRef.current === sid) {
        scheduleNextJamPoll(cleanCode, sid, nextDelay);
      }
    }
  };

  const connectJamRoom = (code: string, role: "host" | "guest") => {
    const sid = ++jamSessionRef.current;
    stopJamPolling();
    const clean = code.toUpperCase().trim();
    jamLastIdRef.current = null;
    jamSeenIdsRef.current = new Set();
    jamPeersMapRef.current = new Map();
    jamPendingSyncRef.current = null;
    jamBackoffMsRef.current = 2500;
    jamLocalServerOffsetRef.current = null;
    setJamRoomCode(clean);
    setJamRole(role);
    setJamPeers([]);
    setJamMessages([]);
    setJamHostTrackTitle(null);
    setJamStatus("connecting");
    setJamError(null);

    const sender = jamUserName || (role === "host" ? "Host" : "Guest");
    publishJamEvent(clean, { type: "join", sender, role });
    if (role === "host") broadcastHostSync(clean);
    pollJamOnce(clean, sid);

    showToast(role === "host" ? `Jam Room ${clean} live!` : `Joining Jam Room ${clean}...`);
  };

  const handleCreateJamRoom = () => {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let suffix = "";
    for (let i = 0; i < 4; i++) suffix += chars[Math.floor(Math.random() * chars.length)];
    connectJamRoom(`WAV-${suffix}`, "host");
  };

  const handleLeaveJamRoom = () => {
    jamSessionRef.current += 1;
    if (jamSeekTimerRef.current) {
      window.clearTimeout(jamSeekTimerRef.current);
      jamSeekTimerRef.current = null;
    }
    if (jamRoomCode) {
      publishJamEvent(jamRoomCode, {
        type: "leave",
        sender: jamUserName || "Listener",
        role: jamRole || "guest",
      });
    }
    stopJamPolling();
    jamPeersMapRef.current = new Map();
    jamPendingSyncRef.current = null;
    setJamRoomCode(null);
    setJamRole(null);
    setJamPeers([]);
    setJamHostTrackTitle(null);
    setJamStatus("idle");
    setJamError(null);
    showToast("Left Jam Room");
  };

  const handleSendJamChat = (text: string) => {
    if (!jamRoomCode) return;
    const sender = jamUserName || "You";
    setJamMessages((m) => [
      ...m.slice(-40),
      { id: `local-${Date.now()}`, sender, text, ts: Date.now() },
    ]);
    publishJamEvent(jamRoomCode, {
      type: "chat",
      sender,
      role: jamRole || "guest",
      text,
    });
  };

  // Presence heartbeat + periodic host sync
  useEffect(() => {
    if (!jamRoomCode || !jamRole) return;
    const id = window.setInterval(() => {
      const st = jamStateRef.current;
      if (!st.code || !st.role) return;
      if (st.role === "host" && st.track?.ytId) {
        broadcastHostSync(st.code);
      } else {
        publishJamEvent(st.code, {
          type: "ping",
          sender: st.userName || "Listener",
          role: st.role,
        });
      }
      syncJamPeersUI();
    }, 12000);
    return () => window.clearInterval(id);
  }, [jamRoomCode, jamRole]);

  // Reliable guest seek/play retry after new YT track loads
  useEffect(() => {
    if (!jamRoomCode || jamRole !== "guest") return;
    const id = window.setInterval(() => {
      const pending = jamPendingSyncRef.current;
      if (!pending) return;
      const cur = jamStateRef.current.track;
      if (!cur || cur.ytId !== pending.ytId) return;
      pending.attempts += 1;
      if (pending.isPlaying) {
        pending.time += 0.9;
        if (pending.attempts === 1 || pending.attempts === 3) {
          setPlaybackRef.current(true);
        }
        if (Math.abs(jamStateRef.current.time - pending.time) > 2.2 && pending.attempts >= 2) {
          handleSeekRef.current(pending.time);
          jamPendingSyncRef.current = null;
        } else if (pending.attempts >= 6) {
          jamPendingSyncRef.current = null;
        }
      } else {
        handleSeekRef.current(pending.time);
        setPlaybackRef.current(false);
        if (pending.attempts >= 2) jamPendingSyncRef.current = null;
      }
    }, 900);
    return () => window.clearInterval(id);
  }, [jamRoomCode, jamRole]);

  // Auto-broadcast when host switches track or toggles play/pause
  useEffect(() => {
    if (jamRole === "host" && jamRoomCode && currentTrack?.ytId) {
      const id = window.setTimeout(() => broadcastHostSync(), 450);
      return () => window.clearTimeout(id);
    }
  }, [jamRole, jamRoomCode, currentTrack?.uid, isPlaying]);

  useEffect(() => {
    return () => {
      stopJamPolling();
    };
  }, []);



  const handleSeek = (sec: number) => {
    setCurrentTime(sec);
    if (jamStateRef.current.role === "host" && jamStateRef.current.code) {
      if (jamSeekTimerRef.current) window.clearTimeout(jamSeekTimerRef.current);
      jamSeekTimerRef.current = window.setTimeout(() => broadcastHostSync(), 250);
    }
    if (!currentTrack) return;
    if (restoredUidRef.current === currentTrack.uid) {
      pendingRestoreSeekRef.current = sec;
      saveLastPlayed(currentTrack, sec);
      return;
    }
    const activeLocal = getActiveLocalAudio();
    if (usesLocalAudio && activeLocal) {
      activeLocal.currentTime = sec;
    } else if (ytReadyRef.current) {
      sendToYtBridge({ cmd: "seek", time: sec });
    }
  };

  // Play Next: insert right after currently playing track (no side effects inside updater)
  const playTrackNextInQueue = (track: Track) => {
    const fresh: Track = {
      ...track,
      uid: `${track.source}-${track.ytId || track.title}-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 5)}`,
    };
    const prev = queueRef.current;
    const idx = currentIndexRef.current;
    if (prev.length === 0 || idx < 0) {
      setQueue([fresh]);
      setCurrentIndex(0);
    } else {
      const next = [...prev];
      next.splice(idx + 1, 0, fresh);
      setQueue(next);
    }
    showToast(`Playing next: ${track.title}`);
  };

  const addToQueue = (track: Track) => {
    const fresh: Track = {
      ...track,
      uid: `${track.source}-${track.ytId || track.title}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    };
    const next = [...queueRef.current, fresh];
    setQueue(next);
    if (currentIndexRef.current === -1) setCurrentIndex(0);
    showToast(`Added to queue: ${track.title}`);
  };

  const handleLoopToggle = () => {
    if (!currentTrack) return;
    if (loopA === null) {
      setLoopA(currentTime);
    } else if (loopB === null) {
      if (currentTime > loopA + 1) {
        setLoopB(currentTime);
        handleSeek(loopA);
      } else {
        setLoopA(null);
      }
    } else {
      setLoopA(null);
      setLoopB(null);
    }
  };

  const handleAddBookmark = () => {
    if (!currentTrack) return;
    const key = getTrackKey(currentTrack);
    const nextItem: BookmarkItem = {
      id: `${Date.now()}`,
      time: currentTime,
      label: `Pin ${formatTime(currentTime)}`,
    };
    const updated = [...bookmarks, nextItem].sort((a, b) => a.time - b.time);
    setBookmarks(updated);
    saveBookmarks(key, updated);
  };

  const handleDeleteBookmark = (id: string) => {
    if (!currentTrack) return;
    const updated = bookmarks.filter((b) => b.id !== id);
    setBookmarks(updated);
    saveBookmarks(getTrackKey(currentTrack), updated);
  };

  const handleSelectPreset = (key: string) => {
    const preset = EQ_PRESETS[key];
    if (!preset) return;
    setActivePreset(key);
    setEqGains([...preset.gains]);
    audioEngine.setAllGains(preset.gains);
  };

  const handleChangeBand = (idx: number, db: number) => {
    setActivePreset("custom");
    setEqGains((prev) => {
      const next = [...prev];
      next[idx] = db;
      return next;
    });
    audioEngine.setBandGain(idx, db);
  };

  const handleChangeReverb = (preset: ReverbPreset) => {
    setReverb(preset);
    audioEngine.setReverb(preset);
  };

  const handleChangeAmbient = (key: AmbientKey, value: number) => {
    setAmbient((prev) => ({ ...prev, [key]: value }));
    audioEngine.setAmbientLevel(key, value);
  };

  const playTrackWithRadio = async (track: Track) => {
    consecutiveErrRef.current = 0;
    const fresh: Track = {
      ...track,
      uid: `ytm-${track.ytId}-${Date.now()}`,
    };
    setQueue([fresh]);
    setCurrentIndex(0);
    setView("player");

    if (fresh.source === "ytmusic" && fresh.ytId) {
      setLoadingRadio(true);
      try {
        const related = await invoke<RawMusicTrack[]>("get_up_next", {
          videoId: fresh.ytId,
        });
        const radioTracks = related.map(toTrack);
        setQueue((prev) => {
          if (prev[0]?.uid !== fresh.uid) return prev;
          return [prev[0], ...radioTracks];
        });
      } catch {
        // ignore
      } finally {
        setLoadingRadio(false);
      }
    }
  };

  const handlePlayPlaylist = async (
    plTracks: PlaylistTrack[],
    startIndex = 0,
    shuffleMode = false
  ) => {
    if (plTracks.length === 0) return;
    let mapped = plTracks.map(fromPlaylistTrack);
    const localPaths = mapped
      .filter((t) => t.source === "local" && t.localPath)
      .map((t) => t.localPath as string);
    if (localPaths.length > 0) {
      try {
        const resolved = await invoke<ResolvedLocalUrls[]>("resolve_local_paths", {
          paths: localPaths,
        });
        const map = new Map(resolved.map((r) => [r.path, r]));
        mapped = mapped.map((t) => {
          if (t.localPath && map.has(t.localPath)) {
            const hit = map.get(t.localPath)!;
            return {
              ...t,
              localUrl: hit.stream_url,
              thumbnail: hit.cover_url || t.thumbnail,
              dataThumbnail: hit.cover_url || t.dataThumbnail,
            };
          }
          return t;
        });
      } catch {}
    }
    if (shuffleMode) {
      mapped = [...mapped].sort(() => Math.random() - 0.5);
      startIndex = 0;
    }
    setQueue(mapped);
    setCurrentIndex(startIndex);
    setView("player");
  };

  const replayWrappedTrack = (stat: TrackStat) => {
    if (stat.key.startsWith("yt:")) {
      const ytId = stat.key.slice(3);
      playTrackWithRadio({
        uid: `ytm-${ytId}-${Date.now()}`,
        source: "ytmusic",
        ytId,
        title: stat.title,
        artist: stat.artist,
        durationText: "",
        thumbnail:
          stat.thumbnail || `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`,
      });
    }
  };

  const saveRecentSearch = (term: string) => {
    const clean = term.trim();
    if (!clean || clean.startsWith("http")) return;
    setRecentSearches((prev) => {
      const next = [clean, ...prev.filter((x) => x.toLowerCase() !== clean.toLowerCase())].slice(0, 6);
      try {
        localStorage.setItem("dhwave_recent_searches_v1", JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  const removeRecentSearch = (term: string) => {
    setRecentSearches((prev) => {
      const next = prev.filter((x) => x !== term);
      try {
        localStorage.setItem("dhwave_recent_searches_v1", JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  // Debounced live search recommendations as you type
  useEffect(() => {
    const trimmed = query.trim();
    if (!sugOpen) {
      sugReqIdRef.current += 1;
      setSugLoading(false);
      return;
    }
    if (trimmed.length < 2 || trimmed.startsWith("http")) {
      setSugQueries([]);
      setSugTracks([]);
      setSugLoading(false);
      setActiveSugIdx(-1);
      return;
    }

    const reqId = ++sugReqIdRef.current;
    setSugLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await invoke<{ queries: string[]; tracks: RawMusicTrack[] }>(
          "get_search_suggestions",
          { query: trimmed }
        );
        if (sugReqIdRef.current !== reqId) return;
        setSugQueries(res.queries || []);
        setSugTracks((res.tracks || []).map(toTrack));
        setActiveSugIdx(-1);
      } catch {
        if (sugReqIdRef.current === reqId) {
          setSugQueries([]);
          setSugTracks([]);
        }
      } finally {
        if (sugReqIdRef.current === reqId) setSugLoading(false);
      }
    }, 170);

    return () => window.clearTimeout(timer);
  }, [query, sugOpen]);

  // Close suggestions dropdown on outside click
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setSugOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, []);

  const executeSearch = async (rawInput: string) => {
    const trimmed = rawInput.trim();
    if (!trimmed) return;
    setSugOpen(false);
    setActiveSugIdx(-1);

    if (
      trimmed.includes("open.spotify.com/playlist/") ||
      trimmed.includes("music.apple.com/") ||
      trimmed.includes("playlist?list=")
    ) {
      setView("playlists");
      showToast("Playlists tab me Import button par yeh link paste karo!");
      return;
    }

    const directId = extractYouTubeId(trimmed);
    if (directId) {
      playTrackWithRadio({
        uid: `ytm-${directId}-${Date.now()}`,
        source: "ytmusic",
        ytId: directId,
        title: "YouTube Music Track",
        artist: directId,
        durationText: "",
        thumbnail: `https://i.ytimg.com/vi/${directId}/hqdefault.jpg`,
      });
      return;
    }

    saveRecentSearch(trimmed);
    const reqId = ++searchReqIdRef.current;
    setSearching(true);
    setView("search");
    try {
      const res = await invoke<RawMusicTrack[]>("search_yt_music", {
        query: trimmed,
      });
      if (searchReqIdRef.current !== reqId) return;
      setSearchResults(res.map(toTrack));
      if (res.length === 0) showToast("Koi song nahi mila.");
    } catch (err) {
      if (searchReqIdRef.current === reqId) showToast(`Search error: ${String(err)}`);
    } finally {
      if (searchReqIdRef.current === reqId) setSearching(false);
    }
  };

  const handleSearch = async (e: FormEvent) => {
    e.preventDefault();
    const list = query.trim().length < 2 ? recentSearches : sugQueries;
    if (sugOpen && activeSugIdx >= 0 && list[activeSugIdx]) {
      const picked = list[activeSugIdx];
      setQuery(picked);
      executeSearch(picked);
      return;
    }
    executeSearch(query);
  };

  const handleMoodClick = async (label: string, moodQuery: string) => {
    if (moodQuery === "__DYNAMIC__") {
      loadDynamicHome();
      return;
    }
    const reqId = ++homeReqIdRef.current;
    setActiveMood(label);
    setLoadingHome(true);
    try {
      const res = await invoke<RawMusicTrack[]>("search_yt_music", {
        query: moodQuery,
      });
      if (homeReqIdRef.current !== reqId) return;
      const shuffled = [...res].sort(() => Math.random() - 0.5);
      setHomeShelves([
        {
          id: `mood-${label}`,
          eyebrow: "Mood Filter",
          title: `${label} Picks`,
          tracks: shuffled.map(toTrack),
        },
      ]);
    } catch {
      if (homeReqIdRef.current === reqId) showToast("Mood songs load nahi hue.");
    } finally {
      if (homeReqIdRef.current === reqId) setLoadingHome(false);
    }
  };

  const handleLocalFiles = (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    const localTracks: Track[] = files.map((file) => {
      const ext = file.name.split(".").pop()?.toUpperCase() || "AUDIO";
      const cleanTitle = file.name.replace(/\.[^/.]+$/, "");
      const blobUrl = URL.createObjectURL(file);
      blobUrlsRef.current.add(blobUrl);
      return {
        uid: `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        source: "local",
        localUrl: blobUrl,
        format: ext,
        title: cleanTitle,
        artist: "Local Lossless",
        durationText: ext,
      };
    });

    const prev = queueRef.current;
    const startIdx = prev.length;
    setQueue([...prev, ...localTracks]);
    if (currentIndexRef.current === -1) setCurrentIndex(startIdx);
    setView("player");
    e.target.value = "";
  };

  const removeFromQueue = (idx: number) => {
    const prev = queueRef.current;
    const cur = currentIndexRef.current;
    const removed = prev[idx];
    if (!removed) return;
    if (removed.localUrl?.startsWith("blob:")) {
      try { URL.revokeObjectURL(removed.localUrl); } catch {}
      blobUrlsRef.current.delete(removed.localUrl);
    }
    const next = prev.filter((_, i) => i !== idx);
    setQueue(next);
    if (idx === cur) {
      if (next.length === 0) {
        setIsPlaying(false);
        stopAllLocalDecks();
        sendToYtBridge({ cmd: "pause" });
        setCurrentIndex(-1);
      } else {
        setCurrentIndex(Math.min(idx, next.length - 1));
      }
    } else if (idx < cur) {
      setCurrentIndex(cur - 1);
    }
  };

  const activeArt = currentTrack?.dataThumbnail || currentTrack?.thumbnail;

  return (
    <div className="relative flex h-screen w-screen flex-col overflow-hidden text-white">
      <LiveBackdrop
        palette={palette}
        isPlaying={isPlaying}
        thumbnail={activeArt}
      />

      {([0, 1] as const).map((deckIdx) => (
        <audio
          key={deckIdx}
          crossOrigin="anonymous"
          ref={deckIdx === 0 ? audioRef : audioRefB}
          onTimeUpdate={(e) => {
            if (activeLocalDeckRef.current !== deckIdx || activeSourceRef.current !== "local") return;
            const ct = e.currentTarget.currentTime;
            setCurrentTime(ct);
            const { a, b } = loopRef.current;
            if (a !== null && b !== null && b > a + 0.5 && ct >= b) {
              e.currentTarget.currentTime = a;
              setCurrentTime(a);
            }
          }}
          onLoadedMetadata={(e) => {
            if (activeLocalDeckRef.current !== deckIdx || activeSourceRef.current !== "local") return;
            const dur = e.currentTarget.duration;
            if (isFinite(dur) && dur > 0) setDuration(dur);
          }}
          onEnded={() => {
            if (activeLocalDeckRef.current !== deckIdx || activeSourceRef.current !== "local") return;
            if (Date.now() - lastAdvanceAtRef.current < 1800) return;
            lastAdvanceAtRef.current = Date.now();
            handleTrackEnded();
          }}
          onPlay={() => {
            if (activeLocalDeckRef.current !== deckIdx || activeSourceRef.current !== "local") return;
            setIsBuffering(false);
            setIsPlaying(true);
          }}
          onPause={() => {
            if (activeLocalDeckRef.current !== deckIdx || activeSourceRef.current !== "local") return;
            setIsPlaying(false);
            if (currentTrackRef.current && restoredUidRef.current !== currentTrackRef.current.uid) {
              saveLastPlayed(currentTrackRef.current, currentTimeRef.current);
            }
          }}
          onWaiting={() => {
            if (activeLocalDeckRef.current !== deckIdx || activeSourceRef.current !== "local") return;
            setIsBuffering(true);
          }}
          onCanPlay={() => {
            if (activeLocalDeckRef.current !== deckIdx || activeSourceRef.current !== "local") return;
            setIsBuffering(false);
          }}
          onError={() => {
            if (activeLocalDeckRef.current !== deckIdx || activeSourceRef.current !== "local") return;
            setIsBuffering(false);
            setIsPlaying(false);
            consecutiveErrRef.current += 1;
            if (ytErrTimerRef.current) window.clearTimeout(ytErrTimerRef.current);
            if (consecutiveErrRef.current >= 3) {
              showToast("Audio file unreadable ya missing hai.");
            } else {
              showToast("Audio load error — next track try kar raha hoon...");
              ytErrTimerRef.current = window.setTimeout(() => {
                ytErrTimerRef.current = null;
                playNextRef.current();
              }, 900);
            }
          }}
        />
      ))}

      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="audio/*,.flac,.wav,.mp3,.m4a,.ogg"
        onChange={handleLocalFiles}
        className="hidden"
      />

      {dragFileHover && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm">
          <div className="rounded-3xl border-2 border-dashed border-white/45 bg-white/10 px-12 py-10 text-center shadow-2xl">
            <FolderPlus className="mx-auto mb-3 h-10 w-10 text-white" />
            <p className="text-lg font-bold text-white">Drop Audio Files or Folder</p>
            <p className="mt-1 text-xs text-white/65">FLAC · WAV · MP3 · M4A · OGG — instant lossless playback</p>
          </div>
        </div>
      )}

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        discordEnabled={discordEnabled}
        setDiscordEnabled={setDiscordEnabled}
        discordClientId={discordClientId}
        setDiscordClientId={setDiscordClientId}
        crossfadeEnabled={crossfadeEnabled}
        setCrossfadeEnabled={setCrossfadeEnabled}
        crossfadeSec={crossfadeSec}
        setCrossfadeSec={setCrossfadeSec}
        updateInfo={updateInfo}
        onUpdateInfo={setUpdateInfo}
        onToast={showToast}
      />

      {ytApiFailed && (
        <div className="fixed bottom-20 right-5 z-40 flex items-center gap-2.5 rounded-full border border-amber-400/35 bg-[#1b160c]/95 px-4 py-1.5 text-xs text-amber-200 shadow-xl backdrop-blur-sm">
          <span>YouTube engine offline</span>
          <button
            onClick={() => {
              setYtApiFailed(false);
              invoke("reload_yt_engine").catch(() => {});
              showToast("Retrying YouTube engine...");
            }}
            className="rounded-full bg-amber-300 px-2.5 py-0.5 text-[11px] font-semibold text-black hover:bg-amber-200"
          >
            Retry
          </button>
        </div>
      )}

      {deskMode && (
        <DeskMode accent={palette.colors[0] || [120, 185, 255]}
          track={
            currentTrack
              ? {
                  title: currentTrack.title,
                  artist: currentTrack.artist,
                  album: currentTrack.album,
                  art: activeArt,
                  ytId: currentTrack.ytId,
                }
              : null
          }
          isPlaying={isPlaying}
          isBuffering={isBuffering}
          currentTime={currentTime}
          duration={duration}
          lyrics={lyrics}
          loadingLyrics={loadingLyrics}
          onTogglePlay={togglePlay}
          onNext={playNext}
          onPrev={playPrev}
          onSeek={handleSeek}
          onClose={() => setDeskMode(false)}
          onOpenPoster={(picked) => setPosterLines(picked)}
        />
      )}

      {posterLines && currentTrack && (
        <PosterStudioModal
          lines={posterLines}
          title={currentTrack.title}
          artist={currentTrack.artist}
          artSrc={activeArt}
          palette={palette}
          onClose={() => setPosterLines(null)}
        />
      )}

      {/* Add to Playlist Quick Modal */}
      {addModalTrack && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-3xl border border-white/15 bg-[#10121b]/95 p-5 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <div className="min-w-0">
                <h3 className="text-sm font-bold">Add to Playlist</h3>
                <p className="truncate text-xs text-white/55">
                  {addModalTrack.title}
                </p>
              </div>
              <button
                onClick={() => setAddModalTrack(null)}
                className="rounded-full p-1 text-white/60 hover:bg-white/15 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="dh-scroll mb-3 max-h-48 space-y-1.5 overflow-y-auto">
              {playlists.length === 0 ? (
                <p className="py-4 text-center text-xs text-white/45">
                  Neeche naam likh kar pehli playlist banao.
                </p>
              ) : (
                playlists.map((pl) => (
                  <button
                    key={pl.id}
                    onClick={() => {
                      const updated = addTrackToPlaylist(
                        pl.id,
                        toPlaylistTrack(addModalTrack)
                      );
                      setPlaylists(updated);
                      showToast(`Added to "${pl.name}"`);
                      setAddModalTrack(null);
                    }}
                    className="flex w-full items-center justify-between rounded-xl border border-white/10 bg-white/[0.05] px-3.5 py-2.5 text-left text-xs font-medium text-white transition hover:bg-white/15"
                  >
                    <span className="truncate">{pl.name}</span>
                    <span className="text-[11px] text-white/45">
                      {pl.tracks.length}
                    </span>
                  </button>
                ))
              )}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!quickPlName.trim()) return;
                const updated = createPlaylist(quickPlName.trim(), "Wav", [
                  toPlaylistTrack(addModalTrack),
                ]);
                setPlaylists(updated);
                showToast(`Created "${quickPlName.trim()}" & added track`);
                setQuickPlName("");
                setAddModalTrack(null);
              }}
              className="flex gap-2 border-t border-white/10 pt-3"
            >
              <input
                type="text"
                value={quickPlName}
                onChange={(e) => setQuickPlName(e.target.value)}
                placeholder="New playlist name..."
                className="flex-1 rounded-xl border border-white/15 bg-white/[0.06] px-3 py-1.5 text-xs text-white placeholder-white/40 outline-none focus:border-white/35"
              />
              <button
                type="submit"
                className="rounded-xl bg-white px-3.5 py-1.5 text-xs font-semibold text-black"
              >
                Create
              </button>
            </form>
          </div>
        </div>
      )}

      <div
        className={`relative z-10 flex h-full w-full flex-col transition-opacity duration-300 ${
          deskMode ? "pointer-events-none opacity-0" : "opacity-100"
        }`}
      >
        <header
          data-tauri-drag-region
          className="relative z-30 flex items-center justify-between gap-4 px-5 pb-3 pt-9"
        >
          <div className="flex items-center gap-2.5 pl-14">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-white/15 backdrop-blur-sm ring-1 ring-white/20">
              <Waves className="h-4 w-4 text-white" />
            </div>
            <span className="text-lg font-semibold tracking-tight">Wav</span>
          </div>

          <form
            ref={searchBoxRef}
            onSubmit={handleSearch}
            className="relative flex w-full max-w-lg items-center"
          >
            <Search className="pointer-events-none absolute left-3.5 h-4 w-4 text-white/55" />
            <input
              type="text"
              value={query}
              onFocus={() => setSugOpen(true)}
              onChange={(e) => {
                setQuery(e.target.value);
                setSugOpen(true);
              }}
              onKeyDown={(e) => {
                const list = query.trim().length < 2 ? recentSearches : sugQueries;
                if (e.key === "ArrowDown" && list.length > 0) {
                  e.preventDefault();
                  setSugOpen(true);
                  setActiveSugIdx((prev) => (prev + 1) % list.length);
                } else if (e.key === "ArrowUp" && list.length > 0) {
                  e.preventDefault();
                  setActiveSugIdx((prev) => (prev <= 0 ? list.length - 1 : prev - 1));
                } else if (e.key === "Escape") {
                  setSugOpen(false);
                  setActiveSugIdx(-1);
                }
              }}
              placeholder="Search songs, albums, artists on YT Music..."
              className="w-full rounded-full border border-white/15 bg-black/25 py-2 pl-10 pr-9 text-sm text-white placeholder-white/45 backdrop-blur-sm outline-none transition focus:border-white/35 focus:bg-black/45"
            />
            {searching || sugLoading ? (
              <Loader2 className="absolute right-3.5 h-4 w-4 animate-spin text-white/75" />
            ) : query ? (
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  setSugQueries([]);
                  setSugTracks([]);
                }}
                className="absolute right-3 rounded-full p-0.5 text-white/50 hover:bg-white/15 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            ) : null}

            {/* Live Recommendations & Recent Searches Dropdown */}
            {sugOpen &&
              ((query.trim().length < 2 && recentSearches.length > 0) ||
                sugQueries.length > 0 ||
                sugTracks.length > 0) && (
                <div className="absolute left-0 right-0 top-[calc(100%+8px)] z-50 overflow-hidden rounded-3xl border border-white/18 bg-[#0e1018]/92 p-2 shadow-[0_24px_60px_rgba(0,0,0,0.65)] backdrop-blur-md">
                  {/* Recent searches when input is empty */}
                  {query.trim().length < 2 && recentSearches.length > 0 && (
                    <div className="space-y-0.5">
                      <p className="px-3 pb-1 pt-1 text-[10px] font-semibold tracking-wider text-white/40 uppercase">
                        Recent Searches
                      </p>
                      {recentSearches.map((term, idx) => (
                        <div
                          key={term}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            setQuery(term);
                            executeSearch(term);
                          }}
                          className={`group flex cursor-pointer items-center gap-2.5 rounded-2xl px-3 py-2 text-xs transition ${
                            activeSugIdx === idx
                              ? "bg-white/18 text-white"
                              : "text-white/80 hover:bg-white/10 hover:text-white"
                          }`}
                        >
                          <Clock className="h-3.5 w-3.5 shrink-0 text-white/45" />
                          <span className="flex-1 truncate font-medium">{term}</span>
                          <button
                            type="button"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              removeRecentSearch(term);
                            }}
                            className="rounded-full p-1 text-white/35 opacity-0 transition group-hover:opacity-100 hover:bg-white/15 hover:text-white"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Text Autocomplete Suggestions */}
                  {query.trim().length >= 2 && sugQueries.length > 0 && (
                    <div className="space-y-0.5">
                      {sugQueries.map((sug, idx) => (
                        <button
                          key={sug}
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            setQuery(sug);
                            executeSearch(sug);
                          }}
                          className={`flex w-full items-center gap-2.5 rounded-2xl px-3 py-2 text-left text-xs transition ${
                            activeSugIdx === idx
                              ? "bg-white/18 text-white"
                              : "text-white/85 hover:bg-white/10 hover:text-white"
                          }`}
                        >
                          <Search className="h-3.5 w-3.5 shrink-0 text-white/45" />
                          <span className="flex-1 truncate font-medium">{sug}</span>
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Direct Instant-Play Song Recommendations */}
                  {query.trim().length >= 2 && sugTracks.length > 0 && (
                    <div
                      className={`space-y-1 ${
                        sugQueries.length > 0
                          ? "mt-2 border-t border-white/10 pt-2"
                          : ""
                      }`}
                    >
                      <p className="px-3 pb-0.5 text-[10px] font-semibold tracking-wider text-white/45 uppercase">
                        Top Songs
                      </p>
                      {sugTracks.map((track) => (
                        <div
                          key={track.uid}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            setSugOpen(false);
                            playTrackWithRadio(track);
                          }}
                          className="group flex cursor-pointer items-center gap-2.5 rounded-2xl px-2.5 py-1.5 transition hover:bg-white/12"
                        >
                          <div className="h-9 w-9 shrink-0 overflow-hidden rounded-lg bg-white/10">
                            <CoverImage
                              src={track.thumbnail}
                              ytId={track.ytId}
                              iconClassName="h-4 w-4 text-white/45"
                            />
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-semibold text-white">
                              {track.title}
                            </p>
                            <p className="truncate text-[11px] text-white/55">
                              {track.artist}
                            </p>
                          </div>
                          <button
                            type="button"
                            title="Play Next"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              playTrackNextInQueue(track);
                            }}
                            className="flex h-7 w-7 items-center justify-center rounded-full bg-white/10 text-white/80 opacity-0 transition group-hover:opacity-100 hover:bg-white hover:text-black"
                          >
                            <ListStart className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
          </form>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setDeskMode(true)}
              className="flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.08] px-3.5 py-1.5 text-xs font-medium text-white/90 backdrop-blur-sm transition hover:bg-white/20"
            >
              <Monitor className="h-3.5 w-3.5" />
              <span>Desk Mode</span>
            </button>
            <button
              onClick={() => fileInputRef.current?.click()}
              className="flex items-center gap-1.5 rounded-full border border-white/20 bg-white/15 px-3.5 py-1.5 text-xs font-medium text-white backdrop-blur-sm transition hover:bg-white/25"
            >
              <FolderPlus className="h-3.5 w-3.5" />
              <span>Local FLAC</span>
            </button>
            {updateInfo?.has_update && (
              <button
                onClick={() => setSettingsOpen(true)}
                className="flex items-center gap-1.5 rounded-full border border-emerald-400/40 bg-emerald-500/20 px-3 py-1.5 text-xs font-semibold text-emerald-200 backdrop-blur-sm transition hover:bg-emerald-500/30"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>v{updateInfo.latest_version}</span>
              </button>
            )}
            <button
              onClick={() => setSettingsOpen(true)}
              title="Settings, Discord RPC, Crossfade & Updates"
              className="relative flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-white/[0.08] text-white/85 backdrop-blur-sm transition hover:bg-white/20"
            >
              <Settings className="h-3.5 w-3.5" />
              {updateInfo?.has_update && (
                <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-emerald-400" />
              )}
            </button>
          </div>
        </header>

        {statusMsg && (
          <div className="pointer-events-none fixed bottom-20 left-1/2 z-40 -translate-x-1/2 rounded-full border border-white/20 bg-black/75 px-4 py-1.5 text-xs font-medium text-white shadow-xl backdrop-blur-sm">
            {statusMsg}
          </div>
        )}

        <div className="flex min-h-0 flex-1 gap-4 px-5 pb-4">
          <nav className="flex w-44 shrink-0 flex-col gap-1.5 rounded-3xl border border-white/12 bg-black/30 p-3">
            <button
              onClick={() => setView("home")}
              className={`flex items-center gap-3 rounded-2xl px-3.5 py-2.5 text-sm font-medium transition ${
                view === "home"
                  ? "bg-white/18 text-white shadow-sm"
                  : "text-white/65 hover:bg-white/10 hover:text-white"
              }`}
            >
              <Home className="h-4 w-4" />
              <span>Home</span>
            </button>

            <button
              onClick={() => setView("search")}
              className={`flex items-center gap-3 rounded-2xl px-3.5 py-2.5 text-sm font-medium transition ${
                view === "search"
                  ? "bg-white/18 text-white shadow-sm"
                  : "text-white/65 hover:bg-white/10 hover:text-white"
              }`}
            >
              <Compass className="h-4 w-4" />
              <span>Search</span>
            </button>

            <button
              onClick={() => setView("playlists")}
              className={`flex items-center justify-between rounded-2xl px-3.5 py-2.5 text-sm font-medium transition ${
                view === "playlists"
                  ? "bg-white/18 text-white shadow-sm"
                  : "text-white/65 hover:bg-white/10 hover:text-white"
              }`}
            >
              <span className="flex items-center gap-3">
                <Library className="h-4 w-4" />
                <span>Playlists</span>
              </span>
              {playlists.length > 0 && (
                <span className="text-[11px] text-white/50">
                  {playlists.length}
                </span>
              )}
            </button>

            <button
              onClick={() => setView("player")}
              className={`flex items-center gap-3 rounded-2xl px-3.5 py-2.5 text-sm font-medium transition ${
                view === "player"
                  ? "bg-white/18 text-white shadow-sm"
                  : "text-white/65 hover:bg-white/10 hover:text-white"
              }`}
            >
              <Disc3
                className="h-4 w-4"
                style={{ animationDuration: "6s" }}
              />
              <span>Now Playing</span>
            </button>

            <button
              onClick={() => setView("library")}
              className={`flex items-center justify-between rounded-2xl px-3.5 py-2.5 text-sm font-medium transition ${
                view === "library"
                  ? "bg-white/18 text-white shadow-sm"
                  : "text-white/65 hover:bg-white/10 hover:text-white"
              }`}
            >
              <span className="flex items-center gap-3">
                <HardDrive className="h-4 w-4" />
                <span>Library</span>
              </span>
              {offlineTracks.length > 0 && (
                <span className="text-[11px] text-emerald-300/80">
                  {offlineTracks.length}
                </span>
              )}
            </button>

            <button
              onClick={() => setView("jam")}
              className={`flex items-center justify-between rounded-2xl px-3.5 py-2.5 text-sm font-medium transition ${
                view === "jam"
                  ? "bg-white/18 text-white shadow-sm"
                  : "text-white/65 hover:bg-white/10 hover:text-white"
              }`}
            >
              <span className="flex items-center gap-3">
                <Users className="h-4 w-4" />
                <span>Jam Room</span>
              </span>
              {jamRoomCode && (
                <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
              )}
            </button>

            <div className="my-1.5 border-t border-white/10" />

            <button
              onClick={() => setView("audiolab")}
              className={`flex items-center justify-between rounded-2xl px-3.5 py-2.5 text-sm font-medium transition ${
                view === "audiolab"
                  ? "bg-white/18 text-white shadow-sm"
                  : "text-white/65 hover:bg-white/10 hover:text-white"
              }`}
            >
              <span className="flex items-center gap-3">
                <Sliders className="h-4 w-4" />
                <span>Audio Lab</span>
              </span>
              {ambientActiveCount > 0 && (
                <span className="h-2 w-2 rounded-full bg-emerald-400" />
              )}
            </button>

            <button
              onClick={() => setView("wrapped")}
              className={`flex items-center gap-3 rounded-2xl px-3.5 py-2.5 text-sm font-medium transition ${
                view === "wrapped"
                  ? "bg-white/18 text-white shadow-sm"
                  : "text-white/65 hover:bg-white/10 hover:text-white"
              }`}
            >
              <BarChart3 className="h-4 w-4" />
              <span>Wrapped</span>
            </button>

            <div className="mt-auto rounded-2xl border border-white/10 bg-white/[0.04] p-3 text-[11px] text-white/55">
              <p className="font-medium text-white/80">Shortcuts</p>
              <p className="mt-1">Space · Play / Pause</p>
              <p className="mt-0.5">⌘K / / · Search</p>
              <p className="mt-0.5">← → · Seek · ↑ ↓ · Vol</p>
              <p className="mt-0.5">S · Shuffle · R · Repeat</p>
              <p className="mt-0.5">L · Lyrics · Q · Queue · D · Desk</p>
            </div>
          </nav>

          <main className="flex min-h-0 flex-1 overflow-hidden">
            {view === "home" && (
              <section className="dh-scroll flex-1 overflow-y-auto rounded-3xl border border-white/12 bg-black/30 p-6">
                <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap gap-2">
                    {MOOD_CHIPS.map((m) => (
                      <button
                        key={m.label}
                        onClick={() => handleMoodClick(m.label, m.query)}
                        className={`rounded-full border px-3.5 py-1.5 text-xs font-medium transition ${
                          activeMood === m.label
                            ? "border-white/40 bg-white text-black"
                            : "border-white/15 bg-white/[0.08] text-white/85 hover:bg-white/[0.16]"
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>

                  <button
                    onClick={loadDynamicHome}
                    disabled={loadingHome}
                    className="flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.08] px-3.5 py-1.5 text-xs font-medium text-white/85 transition hover:bg-white/20 disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${
                        loadingHome ? "animate-spin" : ""
                      }`}
                    />
                    <span>Refresh Picks</span>
                  </button>
                </div>

                {loadingHome ? (
                  <div className="flex h-64 flex-col items-center justify-center gap-3 text-white/60">
                    <Loader2 className="h-7 w-7 animate-spin" />
                    <p className="text-xs">
                      Curating fresh picks for your vibe...
                    </p>
                  </div>
                ) : (
                  <div className="space-y-8">
                    {homeShelves.map((shelf) => (
                      <div key={shelf.id}>
                        <div className="mb-3.5">
                          <p className="text-[11px] font-medium tracking-widest text-white/50 uppercase">
                            {shelf.eyebrow}
                          </p>
                          <h2 className="text-xl font-bold tracking-tight">
                            {shelf.title}
                          </h2>
                        </div>

                        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
                          {shelf.tracks.map((track) => (
                            <div
                              key={track.uid}
                              onClick={() => playTrackWithRadio(track)}
                              className="group cursor-pointer rounded-2xl border border-white/[0.06] bg-white/[0.05] p-3 transition hover:border-white/20 hover:bg-white/[0.12]"
                            >
                              <div className="relative mb-3 aspect-square w-full overflow-hidden rounded-xl bg-black/30 shadow-lg">
                                <CoverImage
                                  src={track.thumbnail}
                                  ytId={track.ytId}
                                  alt={track.title}
                                  className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                                  iconClassName="h-10 w-10 text-white/30"
                                />
                                <div className="absolute inset-0 flex items-center justify-center bg-black/35 opacity-0 transition group-hover:opacity-100">
                                  <div className="flex h-11 w-11 items-center justify-center rounded-full bg-white text-black shadow-xl">
                                    <Play className="ml-0.5 h-5 w-5 fill-current" />
                                  </div>
                                </div>

                                {/* Hover Quick Actions: Play Next & Add to Playlist */}
                                <div className="absolute right-2 top-2 flex gap-1 opacity-0 transition group-hover:opacity-100">
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      playTrackNextInQueue(track);
                                    }}
                                    title="Play Next"
                                    className="flex h-7 w-7 items-center justify-center rounded-full bg-black/65 text-white backdrop-blur-md transition hover:bg-white hover:text-black"
                                  >
                                    <ListStart className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setAddModalTrack(track);
                                    }}
                                    title="Add to Playlist"
                                    className="flex h-7 w-7 items-center justify-center rounded-full bg-black/65 text-white backdrop-blur-md transition hover:bg-white hover:text-black"
                                  >
                                    <ListPlus className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </div>
                              <p className="truncate text-sm font-semibold text-white">
                                {track.title}
                              </p>
                              <p className="mt-0.5 truncate text-xs text-white/60">
                                {track.artist}
                              </p>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            {view === "search" && (
              <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-3xl border border-white/12 bg-black/30 p-6">
                <div className="mb-4 flex items-center justify-between">
                  <h2 className="text-lg font-bold tracking-tight">
                    Songs on YouTube Music
                  </h2>
                  <span className="text-xs text-white/50">
                    {searchResults.length} tracks
                  </span>
                </div>

                <div className="dh-scroll flex-1 space-y-1.5 overflow-y-auto pr-1">
                  {searchResults.length === 0 && !searching && (
                    <p className="py-20 text-center text-sm text-white/45">
                      Upar koi song ya artist search karo — official square album art ke saath songs aayenge.
                    </p>
                  )}
                  {searchResults.map((track) => (
                    <div
                      key={track.uid}
                      onClick={() => playTrackWithRadio(track)}
                      className="group flex cursor-pointer items-center gap-3.5 rounded-2xl border border-transparent bg-white/[0.04] p-2.5 transition hover:border-white/15 hover:bg-white/[0.12]"
                    >
                      <div className="h-12 w-12 shrink-0 overflow-hidden rounded-xl shadow-md">
                        <CoverImage
                          src={track.thumbnail}
                          ytId={track.ytId}
                          alt={track.title}
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-white">
                          {track.title}
                        </p>
                        <p className="truncate text-xs text-white/60">
                          {track.artist}
                          {track.album ? ` · ${track.album}` : ""}
                        </p>
                      </div>
                      <span className="text-xs tabular-nums text-white/45">
                        {track.durationText}
                      </span>

                      <div className="flex items-center gap-1 opacity-0 transition group-hover:opacity-100">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            playTrackNextInQueue(track);
                          }}
                          title="Play Next"
                          className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-white/85 hover:bg-white hover:text-black"
                        >
                          <ListStart className="h-3.5 w-3.5" />
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setAddModalTrack(track);
                          }}
                          title="Add to Playlist"
                          className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-white/85 hover:bg-white hover:text-black"
                        >
                          <ListPlus className="h-3.5 w-3.5" />
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            addToQueue(track);
                          }}
                          title="Add to Queue"
                          className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-white/85 hover:bg-white hover:text-black"
                        >
                          <Plus className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {view === "playlists" && (
              <PlaylistsPanel
                playlists={playlists}
                onCreatePlaylist={(name, source, tracks) => {
                  const updated = createPlaylist(name, source, tracks);
                  setPlaylists(updated);
                  showToast(`Playlist "${name}" saved!`);
                }}
                onDeletePlaylist={(id) => {
                  setPlaylists(deletePlaylist(id));
                  showToast("Playlist deleted");
                }}
                onRemoveTrack={(plId, idx) => {
                  setPlaylists(removeTrackFromPlaylist(plId, idx));
                }}
                onPlayPlaylist={handlePlayPlaylist}
                onPlayNextTrack={(pt) =>
                  playTrackNextInQueue(fromPlaylistTrack(pt))
                }
              />
            )}

            {view === "audiolab" && (
              <AudioLabPanel
                eqGains={eqGains}
                activePreset={activePreset}
                reverb={reverb}
                ambient={ambient}
                isLocalTrack={usesLocalAudio}
                onSelectPreset={handleSelectPreset}
                onChangeBand={handleChangeBand}
                onChangeReverb={handleChangeReverb}
                onChangeAmbient={handleChangeAmbient}
              />
            )}

            {view === "library" && (
              <section className="dh-scroll flex-1 overflow-y-auto rounded-3xl border border-white/12 bg-black/30 p-6">
                <LocalLibraryPanel
                  offlineTracks={offlineTracks}
                  onRefreshOffline={refreshOfflineTracks}
                  onRemoveOffline={handleRemoveOfflineTrack}
                  onPlayLocalList={handlePlayLocalScannedList}
                  onPlayOfflineList={handlePlayOfflineList}
                  onPlayNextLocal={handlePlayNextLocalScanned}
                  onToast={showToast}
                />
              </section>
            )}

            {view === "jam" && (
              <section className="dh-scroll flex-1 overflow-y-auto rounded-3xl border border-white/12 bg-black/30 p-6">
                <JamRoomPanel
                  roomCode={jamRoomCode}
                  role={jamRole}
                  userName={jamUserName}
                  setUserName={setJamUserName}
                  peers={jamPeers}
                  messages={jamMessages}
                  status={jamStatus}
                  errorMsg={jamError}
                  currentTrackTitle={currentTrack?.title}
                  hostTrackTitle={jamHostTrackTitle || undefined}
                  onCreateRoom={handleCreateJamRoom}
                  onJoinRoom={(code) => connectJamRoom(code, "guest")}
                  onLeaveRoom={handleLeaveJamRoom}
                  onSendChat={handleSendJamChat}
                  onForceSync={() => {
                    broadcastHostSync();
                    showToast("Synced room playback!");
                  }}
                />
              </section>
            )}

            {view === "wrapped" && (
              <WrappedPanel
                data={wrapped}
                onReset={() => {
                  resetWrapped();
                  setWrapped(loadWrapped());
                }}
                onReplayTrack={replayWrappedTrack}
              />
            )}

            {view === "player" && (
              <div
                className={`grid min-h-0 flex-1 grid-cols-1 gap-4 ${
                  playerSideTab !== "none"
                    ? "md:grid-cols-[1fr_360px] xl:grid-cols-[1fr_400px]"
                    : ""
                }`}
              >
                <section className="dh-no-scroll relative flex min-h-0 flex-col items-center justify-center overflow-y-auto rounded-3xl border border-white/12 bg-black/30 p-6 pt-14 text-center">
                  <div className="absolute right-4 top-4 flex items-center gap-1.5">
                    <button
                      onClick={() =>
                        setPlayerSideTab((prev) =>
                          prev === "lyrics" ? "none" : "lyrics"
                        )
                      }
                      title="Toggle Lyrics (L)"
                      className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                        playerSideTab === "lyrics"
                          ? "border-white bg-white text-black shadow-md"
                          : "border-white/15 bg-white/[0.08] text-white/85 hover:bg-white/18"
                      }`}
                    >
                      <Mic2 className="h-3.5 w-3.5" />
                      <span>Lyrics</span>
                    </button>
                    <button
                      onClick={() =>
                        setPlayerSideTab((prev) =>
                          prev === "queue" ? "none" : "queue"
                        )
                      }
                      title="Toggle Up Next Queue (Q)"
                      className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                        playerSideTab === "queue"
                          ? "border-white bg-white text-black shadow-md"
                          : "border-white/15 bg-white/[0.08] text-white/85 hover:bg-white/18"
                      }`}
                    >
                      <Radio className="h-3.5 w-3.5" />
                      <span>Queue ({queue.length})</span>
                    </button>
                  </div>

                  {vinylMode ? (
                    <div className="mb-3 shrink-0">
                      <VinylDisc
                        coverUrl={activeArt}
                        ytId={currentTrack?.ytId}
                        isPlaying={isPlaying && !deskMode}
                        size={232}
                        accent={palette.colors[0] || [120, 185, 255]}
                      />
                    </div>
                  ) : (
                    <div
                      className={`relative mb-3 aspect-square w-48 max-w-[245px] shrink-0 overflow-hidden rounded-3xl border border-white/20 bg-white/10 shadow-[0_30px_80px_rgba(0,0,0,0.55)] transition-transform duration-500 sm:w-56 ${
                        isPlaying ? "scale-100" : "scale-[0.94]"
                      }`}
                    >
                      <CoverImage
                        src={activeArt}
                        ytId={currentTrack?.ytId}
                        alt={currentTrack?.title}
                        iconClassName="h-20 w-20 text-white/30"
                      />
                    </div>
                  )}

                  <div className="mb-3 w-full max-w-[260px] shrink-0 opacity-90">
                    <AudioVisualizer
                      isPlaying={isPlaying && !deskMode}
                      accent={palette.colors[0] || [120, 185, 255]}
                      height={32}
                      bars={30}
                    />
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="rounded-full border border-white/15 bg-white/10 px-3 py-0.5 text-[10px] font-semibold tracking-wider text-white/85 uppercase">
                      {currentTrack
                        ? activeOffline
                          ? "OFFLINE CACHED · DSP READY"
                          : currentTrack.source === "local"
                          ? `LOCAL LOSSLESS · ${currentTrack.format}`
                          : "YT MUSIC · ART TRACK"
                        : "WAV"}
                    </span>
                    <button
                      onClick={() => setVinylMode((v) => !v)}
                      className={`rounded-full border px-2.5 py-0.5 text-[10px] font-semibold transition ${
                        vinylMode
                          ? "border-white/40 bg-white text-black"
                          : "border-white/15 bg-white/[0.07] text-white/75 hover:bg-white/15"
                      }`}
                    >
                      {vinylMode ? "Cover" : "Vinyl"}
                    </button>
                  </div>

                  <h1 className="mt-2 max-w-md truncate text-2xl font-bold tracking-tight">
                    {currentTrack?.title || "Nothing Playing"}
                  </h1>
                  <p className="mt-0.5 max-w-sm truncate text-sm text-white/65">
                    {currentTrack
                      ? `${currentTrack.artist}${
                          currentTrack.album ? ` · ${currentTrack.album}` : ""
                        }`
                      : "Home ya Search se koi song chalao"}
                  </p>

                  <div className="mt-5 w-full max-w-md">
                    <div className="relative">
                      {loopA !== null && loopB !== null && duration > 0 && (
                        <div
                          className="pointer-events-none absolute top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-emerald-400/80"
                          style={{
                            left: `${(loopA / duration) * 100}%`,
                            width: `${((loopB - loopA) / duration) * 100}%`,
                          }}
                        />
                      )}
                      <input
                        type="range"
                        min={0}
                        max={duration || 100}
                        step={0.5}
                        value={currentTime}
                        onChange={(e) => handleSeek(Number(e.target.value))}
                        className="dh-slider relative z-10 w-full"
                      />
                    </div>
                    <div className="mt-1 flex justify-between text-[11px] tabular-nums text-white/60">
                      <span>{formatTime(currentTime)}</span>
                      <span>{formatTime(duration)}</span>
                    </div>
                  </div>

                  <div className="mt-3 flex items-center gap-6">
                    <button
                      onClick={toggleShuffle}
                      title="Shuffle (S)"
                      className={`relative transition hover:scale-110 ${
                        shuffle ? "text-emerald-300" : "text-white/45 hover:text-white/85"
                      }`}
                    >
                      <Shuffle className="h-4 w-4" />
                      {shuffle && (
                        <span className="absolute -bottom-1.5 left-1/2 h-1 w-1 -translate-x-1/2 rounded-full bg-emerald-300" />
                      )}
                    </button>
                    <button
                      onClick={playPrev}
                      className="text-white/80 transition hover:scale-110 hover:text-white"
                    >
                      <SkipBack className="h-6 w-6 fill-current" />
                    </button>
                    <button
                      onClick={togglePlay}
                      className="flex h-14 w-14 items-center justify-center rounded-full bg-white text-black shadow-2xl transition hover:scale-105 active:scale-95"
                    >
                      {isPlaying ? (
                        <Pause className="h-6 w-6 fill-current" />
                      ) : (
                        <Play className="ml-0.5 h-6 w-6 fill-current" />
                      )}
                    </button>
                    <button
                      onClick={playNext}
                      className="text-white/80 transition hover:scale-110 hover:text-white"
                    >
                      <SkipForward className="h-6 w-6 fill-current" />
                    </button>
                    <button
                      onClick={cycleRepeatMode}
                      title={`Repeat: ${repeatMode} (R)`}
                      className={`relative transition hover:scale-110 ${
                        repeatMode !== "off"
                          ? "text-emerald-300"
                          : "text-white/45 hover:text-white/85"
                      }`}
                    >
                      {repeatMode === "one" ? (
                        <Repeat1 className="h-4 w-4" />
                      ) : (
                        <Repeat className="h-4 w-4" />
                      )}
                      {repeatMode !== "off" && (
                        <span className="absolute -bottom-1.5 left-1/2 h-1 w-1 -translate-x-1/2 rounded-full bg-emerald-300" />
                      )}
                    </button>
                  </div>

                  {currentTrack && (
                    <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                      <button
                        onClick={handleLoopToggle}
                        className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-medium transition ${
                          loopA !== null && loopB !== null
                            ? "border-emerald-400/50 bg-emerald-400/20 text-emerald-100"
                            : loopA !== null
                            ? "border-amber-300/50 bg-amber-400/20 text-amber-100"
                            : "border-white/15 bg-white/[0.07] text-white/80 hover:bg-white/15"
                        }`}
                      >
                        <Repeat className="h-3 w-3" />
                        <span>
                          {loopA === null
                            ? "A-B Loop"
                            : loopB === null
                            ? `Set B (A: ${formatTime(loopA)})`
                            : `Loop ${formatTime(loopA)}–${formatTime(loopB)}`}
                        </span>
                      </button>

                      <button
                        onClick={handleAddBookmark}
                        className="flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.07] px-3 py-1 text-[11px] font-medium text-white/80 transition hover:bg-white/15"
                      >
                        <Bookmark className="h-3 w-3" />
                        <span>Pin</span>
                      </button>

                      <button
                        onClick={() => setAddModalTrack(currentTrack)}
                        className="flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.07] px-3 py-1 text-[11px] font-medium text-white/80 transition hover:bg-white/15"
                      >
                        <ListPlus className="h-3 w-3" />
                        <span>Playlist</span>
                      </button>

                      {currentTrack.source === "ytmusic" && currentTrack.ytId && (
                        <button
                          onClick={() => handleCacheTrackOffline(currentTrack)}
                          disabled={Boolean(cachingYtIds[currentTrack.ytId])}
                          className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-medium transition ${
                            activeOffline
                              ? "border-emerald-400/45 bg-emerald-500/20 text-emerald-200"
                              : "border-white/15 bg-white/[0.07] text-white/80 hover:bg-white/15"
                          }`}
                        >
                          {Boolean(cachingYtIds[currentTrack.ytId]) ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : activeOffline ? (
                            <Check className="h-3 w-3" />
                          ) : (
                            <Download className="h-3 w-3" />
                          )}
                          <span>
                            {Boolean(cachingYtIds[currentTrack.ytId])
                              ? "Saving..."
                              : activeOffline
                              ? "Offline"
                              : "Save Offline"}
                          </span>
                        </button>
                      )}

                      <div className="ml-1 flex items-center gap-2">
                        <button
                          onClick={() => setMuted((m) => !m)}
                          className="text-white/65 hover:text-white"
                        >
                          {muted || volume === 0 ? (
                            <VolumeX className="h-4 w-4" />
                          ) : (
                            <Volume2 className="h-4 w-4" />
                          )}
                        </button>
                        <input
                          type="range"
                          min={0}
                          max={100}
                          value={muted ? 0 : volume}
                          onChange={(e) => {
                            setMuted(false);
                            setVolume(Number(e.target.value));
                          }}
                          className="dh-slider w-20"
                        />
                      </div>
                    </div>
                  )}

                  {bookmarks.length > 0 && (
                    <div className="mt-3 flex max-w-md flex-wrap items-center justify-center gap-1.5">
                      {bookmarks.map((bm) => (
                        <div
                          key={bm.id}
                          className="flex items-center gap-1 rounded-full border border-white/15 bg-white/10 py-0.5 pl-2.5 pr-1.5 text-[11px] text-white/90"
                        >
                          <button
                            onClick={() => handleSeek(bm.time)}
                            className="hover:underline"
                          >
                            {bm.label}
                          </button>
                          <button
                            onClick={() => handleDeleteBookmark(bm.id)}
                            className="rounded-full p-0.5 text-white/50 hover:bg-white/20 hover:text-white"
                          >
                            <X className="h-2.5 w-2.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                {playerSideTab !== "none" && (
                <aside className="flex min-h-0 flex-col overflow-hidden rounded-3xl border border-white/12 bg-black/32 p-5">
                  <div className="mb-3.5 flex items-center gap-1.5">
                  <div className="grid flex-1 grid-cols-2 gap-1 rounded-2xl bg-white/[0.06] p-1">
                    <button
                      onClick={() => setPlayerSideTab("lyrics")}
                      className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-semibold transition ${
                        playerSideTab === "lyrics"
                          ? "bg-white/18 text-white shadow-sm"
                          : "text-white/60 hover:text-white"
                      }`}
                    >
                      <Mic2 className="h-3.5 w-3.5" />
                      <span>Lyrics</span>
                    </button>
                    <button
                      onClick={() => setPlayerSideTab("queue")}
                      className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-semibold transition ${
                        playerSideTab === "queue"
                          ? "bg-white/18 text-white shadow-sm"
                          : "text-white/60 hover:text-white"
                      }`}
                    >
                      <Radio className="h-3.5 w-3.5" />
                      <span>Up Next ({queue.length})</span>
                      {loadingRadio && (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      )}
                    </button>
                  </div>
                  <button
                    onClick={() => setPlayerSideTab("none")}
                    title="Close panel"
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-white/[0.06] text-white/60 transition hover:bg-white/15 hover:text-white"
                  >
                    <X className="h-4 w-4" />
                  </button>
                  </div>

                  {playerSideTab === "lyrics" ? (
                    <div className="min-h-0 flex-1 overflow-hidden">
                      <LyricsPanel
                        lyrics={lyrics}
                        loading={loadingLyrics}
                        currentTime={currentTime}
                        isPlaying={isPlaying && !deskMode}
                        isBuffering={isBuffering}
                        trackTitle={currentTrack?.title || ""}
                        trackArtist={currentTrack?.artist || ""}
                        onSeek={handleSeek}
                        onOpenPoster={(picked) => setPosterLines(picked)}
                        onSelectOverride={(parsed) => {
                          setLyrics(parsed);
                          if (currentTrack) {
                            try {
                              const raw = localStorage.getItem("dhwave_lyric_overrides_v1");
                              const map = raw ? JSON.parse(raw) : {};
                              const safeMap: Record<string, ParsedLyrics> =
                                map && typeof map === "object" && !Array.isArray(map) ? map : {};
                              safeMap[getTrackKey(currentTrack)] = parsed;
                              const keys = Object.keys(safeMap);
                              if (keys.length > 100) {
                                for (const oldKey of keys.slice(0, keys.length - 100)) {
                                  delete safeMap[oldKey];
                                }
                              }
                              localStorage.setItem("dhwave_lyric_overrides_v1", JSON.stringify(safeMap));
                              showToast("Lyrics updated & saved for this song!");
                            } catch {
                              showToast("Storage full — lyric override session tak hi rahega.");
                            }
                          }
                        }}
                      />
                    </div>
                  ) : (
                    <div className="flex min-h-0 flex-1 flex-col">
                      {queue.length > 0 && (
                        <div className="mb-2.5 flex items-center justify-between gap-2 px-1">
                          <span className="text-[10px] uppercase tracking-wider text-white/40">
                            Drag to reorder
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              onClick={handleSaveQueueAsPlaylist}
                              className="flex items-center gap-1 rounded-lg bg-white/[0.08] px-2 py-1 text-[11px] text-white/80 transition hover:bg-white/15"
                              title="Save current queue as playlist"
                            >
                              <Save className="h-3 w-3" />
                              <span>Save</span>
                            </button>
                            <button
                              onClick={handleClearQueue}
                              className="flex items-center gap-1 rounded-lg bg-white/[0.08] px-2 py-1 text-[11px] text-white/70 transition hover:bg-red-500/25 hover:text-red-200"
                              title="Clear upcoming queue"
                            >
                              <Trash2 className="h-3 w-3" />
                              <span>Clear</span>
                            </button>
                          </div>
                        </div>
                      )}
                      <div className="dh-scroll flex-1 space-y-1.5 overflow-y-auto pr-1">
                        {queue.length === 0 ? (
                          <div className="flex h-full flex-col items-center justify-center text-center text-xs text-white/45">
                            <ListMusic className="mb-2 h-6 w-6 opacity-50" />
                            <p>Koi song chalao — Up Next Radio apne aap ban jayega.</p>
                          </div>
                        ) : (
                          queue.map((track, idx) => {
                            const active = idx === currentIndex;
                            const isDragOver = dragOverQueueIdx === idx && dragQueueIdx !== idx;
                            return (
                              <div
                                key={track.uid}
                                data-wav-queue-idx={idx}
                                onPointerDown={(e) => startQueuePointerDrag(e, idx)}
                                onClick={() => {
                                  if (suppressQueueClickRef.current) return;
                                  setCurrentIndex(idx);
                                }}
                                className={`group flex select-none cursor-grab active:cursor-grabbing items-center gap-2.5 rounded-2xl p-2 transition ${
                                  dragQueueIdx === idx
                                    ? "scale-[0.98] border border-white/30 bg-white/15 opacity-55"
                                    : isDragOver
                                    ? "border border-sky-400/80 bg-sky-400/20 shadow-[0_0_0_1px_rgba(56,189,248,0.4)]"
                                    : active
                                    ? "border border-white/25 bg-white/18"
                                    : "border border-transparent hover:bg-white/[0.09]"
                                }`}
                              >
                                <GripVertical className="h-3.5 w-3.5 shrink-0 cursor-grab text-white/30 group-hover:text-white/65" />
                                <div className="h-10 w-10 shrink-0 overflow-hidden rounded-xl bg-white/10">
                                  <CoverImage
                                    src={track.dataThumbnail || track.thumbnail}
                                    ytId={track.ytId}
                                    iconClassName="h-4 w-4 text-white/50"
                                  />
                                </div>
                                <div className="min-w-0 flex-1">
                                  <p className="truncate text-xs font-medium text-white">
                                    {track.title}
                                  </p>
                                  <p className="truncate text-[11px] text-white/55">
                                    {track.artist}
                                  </p>
                                </div>
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    removeFromQueue(idx);
                                  }}
                                  className="rounded-lg p-1 text-white/40 opacity-0 transition group-hover:opacity-100 hover:bg-white/15 hover:text-white"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            );
                          })
                        )}
                      </div>
                    </div>
                  )}
                </aside>
                )}
              </div>
            )}
          </main>
        </div>

        {currentTrack && view !== "player" && (
          <footer className="mx-5 mb-4 flex items-center justify-between gap-4 rounded-2xl border border-white/15 bg-black/45 px-4 py-2.5">
            <div
              onClick={() => setView("player")}
              className="flex min-w-0 flex-1 cursor-pointer items-center gap-3"
            >
              <div className="h-11 w-11 shrink-0 overflow-hidden rounded-xl shadow-md">
                <CoverImage
                  src={activeArt}
                  ytId={currentTrack?.ytId}
                  iconClassName="h-5 w-5 text-white/45"
                />
              </div>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-white">
                  {currentTrack.title}
                </p>
                <p className="truncate text-xs text-white/60">
                  {currentTrack.artist}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-4">
              <button
                onClick={toggleShuffle}
                title="Shuffle (S)"
                className={`transition ${
                  shuffle ? "text-emerald-300" : "text-white/45 hover:text-white"
                }`}
              >
                <Shuffle className="h-3.5 w-3.5" />
              </button>
              <button
                onClick={playPrev}
                className="text-white/75 hover:text-white"
              >
                <SkipBack className="h-4 w-4 fill-current" />
              </button>
              <button
                onClick={togglePlay}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-black"
              >
                {isPlaying ? (
                  <Pause className="h-4 w-4 fill-current" />
                ) : (
                  <Play className="ml-0.5 h-4 w-4 fill-current" />
                )}
              </button>
              <button
                onClick={playNext}
                className="text-white/75 hover:text-white"
              >
                <SkipForward className="h-4 w-4 fill-current" />
              </button>
              <button
                onClick={cycleRepeatMode}
                title={`Repeat: ${repeatMode} (R)`}
                className={`transition ${
                  repeatMode !== "off"
                    ? "text-emerald-300"
                    : "text-white/45 hover:text-white"
                }`}
              >
                {repeatMode === "one" ? (
                  <Repeat1 className="h-3.5 w-3.5" />
                ) : (
                  <Repeat className="h-3.5 w-3.5" />
                )}
              </button>
            </div>

            <div className="flex flex-1 items-center justify-end gap-3">
              <button
                onClick={() => setMuted((m) => !m)}
                className="text-white/65 hover:text-white"
              >
                {muted || volume === 0 ? (
                  <VolumeX className="h-4 w-4" />
                ) : (
                  <Volume2 className="h-4 w-4" />
                )}
              </button>
              <input
                type="range"
                min={0}
                max={100}
                value={muted ? 0 : volume}
                onChange={(e) => {
                  setMuted(false);
                  setVolume(Number(e.target.value));
                }}
                className="dh-slider w-24"
              />
              <button
                onClick={() => setDeskMode(true)}
                className="rounded-lg p-1.5 text-white/65 hover:bg-white/10 hover:text-white"
              >
                <Monitor className="h-4 w-4" />
              </button>
              <button
                onClick={() => setView("player")}
                className="rounded-lg p-1.5 text-white/65 hover:bg-white/10 hover:text-white"
              >
                <Maximize2 className="h-4 w-4" />
              </button>
            </div>
          </footer>
        )}
      </div>
    </div>
  );
}
