export interface BookmarkItem {
  id: string;
  time: number;
  label: string;
}

export interface TrackStat {
  key: string;
  title: string;
  artist: string;
  thumbnail?: string;
  seconds: number;
  plays: number;
  lastPlayed: number;
}

export interface WrappedData {
  totalSeconds: number;
  hours: number[]; // length 24 (seconds per hour of day)
  tracks: Record<string, TrackStat>;
}

const WRAPPED_KEY = "dhwave_wrapped_v1";
const BOOKMARKS_KEY = "dhwave_bookmarks_v1";

function emptyWrapped(): WrappedData {
  return {
    totalSeconds: 0,
    hours: Array(24).fill(0),
    tracks: {},
  };
}

export function loadWrapped(): WrappedData {
  try {
    const raw = localStorage.getItem(WRAPPED_KEY);
    if (!raw) return emptyWrapped();
    const parsed = JSON.parse(raw) as WrappedData;
    if (!parsed || typeof parsed !== "object") return emptyWrapped();
    if (!parsed.tracks || typeof parsed.tracks !== "object") parsed.tracks = {};
    if (typeof parsed.totalSeconds !== "number" || !isFinite(parsed.totalSeconds)) parsed.totalSeconds = 0;
    if (!Array.isArray(parsed.hours) || parsed.hours.length !== 24) {
      parsed.hours = Array(24).fill(0);
    }
    return parsed;
  } catch {
    return emptyWrapped();
  }
}

export function recordListeningTick(
  track: {
    key: string;
    title: string;
    artist: string;
    thumbnail?: string;
  },
  deltaSec: number,
  isNewPlay = false
) {
  const data = loadWrapped();
  const hour = new Date().getHours();
  data.totalSeconds += deltaSec;
  data.hours[hour] = (data.hours[hour] || 0) + deltaSec;

  const existing = data.tracks[track.key] || {
    key: track.key,
    title: track.title,
    artist: track.artist,
    thumbnail: track.thumbnail,
    seconds: 0,
    plays: 0,
    lastPlayed: Date.now(),
  };

  existing.seconds += deltaSec;
  if (isNewPlay) existing.plays += 1;
  if (track.thumbnail && !existing.thumbnail) {
    existing.thumbnail = track.thumbnail;
  }
  existing.lastPlayed = Date.now();
  data.tracks[track.key] = existing;

  try {
    localStorage.setItem(WRAPPED_KEY, JSON.stringify(data));
  } catch {
    // ignore storage quota errors
  }
}

export function resetWrapped() {
  localStorage.removeItem(WRAPPED_KEY);
}

export function loadBookmarks(trackKey: string): BookmarkItem[] {
  try {
    const raw = localStorage.getItem(BOOKMARKS_KEY);
    if (!raw) return [];
    const all = JSON.parse(raw) as Record<string, BookmarkItem[]>;
    return (all[trackKey] || []).sort((a, b) => a.time - b.time);
  } catch {
    return [];
  }
}

export function saveBookmarks(trackKey: string, items: BookmarkItem[]) {
  try {
    const raw = localStorage.getItem(BOOKMARKS_KEY);
    const all: Record<string, BookmarkItem[]> = raw ? JSON.parse(raw) : {};
    all[trackKey] = [...items].sort((a, b) => a.time - b.time);
    localStorage.setItem(BOOKMARKS_KEY, JSON.stringify(all));
  } catch {
    // ignore
  }
}
