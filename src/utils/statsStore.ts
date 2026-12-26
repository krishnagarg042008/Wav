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

export interface WrappedPeriodBucket {
  totalSeconds: number;
  hours: number[]; // length 24 (seconds per hour of day)
  tracks: Record<string, TrackStat>;
}

export interface WrappedData extends WrappedPeriodBucket {
  daily: Record<string, WrappedPeriodBucket>;   // YYYY-MM-DD (local time)
  monthly: Record<string, WrappedPeriodBucket>; // YYYY-MM (local time)
  yearly: Record<string, WrappedPeriodBucket>;  // YYYY (local time)
}

const WRAPPED_KEY = "dhwave_wrapped_v1";
const BOOKMARKS_KEY = "dhwave_bookmarks_v1";

const MAX_TRACK_STATS_ALL = 500;
const MAX_TRACK_STATS_YEAR = 400;
const MAX_TRACK_STATS_MONTH = 250;
const MAX_TRACK_STATS_DAY = 120;
const MAX_DAILY_BUCKETS = 60;
const MAX_MONTHLY_BUCKETS = 36;

export function emptyBucket(): WrappedPeriodBucket {
  return {
    totalSeconds: 0,
    hours: Array(24).fill(0),
    tracks: {},
  };
}

function emptyWrapped(): WrappedData {
  return {
    ...emptyBucket(),
    daily: {},
    monthly: {},
    yearly: {},
  };
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

export function getLocalDateKeys(d: Date = new Date()): {
  dayKey: string;
  monthKey: string;
  yearKey: string;
} {
  const y = d.getFullYear();
  const m = pad2(d.getMonth() + 1);
  const day = pad2(d.getDate());
  return {
    dayKey: `${y}-${m}-${day}`,
    monthKey: `${y}-${m}`,
    yearKey: String(y),
  };
}

function sanitizeBucket(raw: unknown): WrappedPeriodBucket {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return emptyBucket();
  }
  const obj = raw as Partial<WrappedPeriodBucket>;
  const cleanTracks: Record<string, TrackStat> = {};
  if (obj.tracks && typeof obj.tracks === "object" && !Array.isArray(obj.tracks)) {
    for (const [k, v] of Object.entries(obj.tracks)) {
      if (v && typeof v === "object" && typeof v.title === "string") {
        cleanTracks[k] = {
          ...v,
          key: typeof v.key === "string" ? v.key : k,
          artist: typeof v.artist === "string" ? v.artist : "Unknown Artist",
          seconds: typeof v.seconds === "number" && isFinite(v.seconds) && v.seconds >= 0 ? v.seconds : 0,
          plays: typeof v.plays === "number" && isFinite(v.plays) && v.plays >= 0 ? v.plays : 0,
          lastPlayed: typeof v.lastPlayed === "number" && isFinite(v.lastPlayed) ? v.lastPlayed : 0,
        };
      }
    }
  }

  const totalSeconds =
    typeof obj.totalSeconds === "number" && isFinite(obj.totalSeconds) && obj.totalSeconds >= 0
      ? obj.totalSeconds
      : 0;

  const hours =
    Array.isArray(obj.hours) && obj.hours.length === 24
      ? obj.hours.map((n) => (typeof n === "number" && isFinite(n) && n >= 0 ? n : 0))
      : Array(24).fill(0);

  return { totalSeconds, hours, tracks: cleanTracks };
}

function sanitizeBucketMap(
  raw: unknown,
  keyPattern: RegExp
): Record<string, WrappedPeriodBucket> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, WrappedPeriodBucket> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (keyPattern.test(k)) {
      out[k] = sanitizeBucket(v);
    }
  }
  return out;
}

export function loadWrapped(): WrappedData {
  try {
    const raw = localStorage.getItem(WRAPPED_KEY);
    if (!raw) return emptyWrapped();
    const parsed = JSON.parse(raw) as Partial<WrappedData>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return emptyWrapped();
    }
    const base = sanitizeBucket(parsed);
    return {
      ...base,
      daily: sanitizeBucketMap(parsed.daily, /^\d{4}-\d{2}-\d{2}$/),
      monthly: sanitizeBucketMap(parsed.monthly, /^\d{4}-\d{2}$/),
      yearly: sanitizeBucketMap(parsed.yearly, /^\d{4}$/),
    };
  } catch {
    return emptyWrapped();
  }
}

function applyTickToBucket(
  bucket: WrappedPeriodBucket,
  track: {
    key: string;
    title: string;
    artist: string;
    thumbnail?: string;
  },
  deltaSec: number,
  isNewPlay: boolean,
  hour: number,
  nowMs: number,
  maxTracks: number
) {
  bucket.totalSeconds += deltaSec;
  bucket.hours[hour] = (bucket.hours[hour] || 0) + deltaSec;

  const existing = bucket.tracks[track.key] || {
    key: track.key,
    title: track.title,
    artist: track.artist,
    thumbnail: track.thumbnail,
    seconds: 0,
    plays: 0,
    lastPlayed: nowMs,
  };

  existing.seconds += deltaSec;
  if (isNewPlay) existing.plays += 1;
  if (track.thumbnail && !existing.thumbnail) {
    existing.thumbnail = track.thumbnail;
  }
  existing.lastPlayed = nowMs;
  bucket.tracks[track.key] = existing;

  const entries = Object.values(bucket.tracks);
  if (entries.length > maxTracks) {
    entries.sort((a, b) => b.seconds - a.seconds || b.lastPlayed - a.lastPlayed);
    const trimmed: Record<string, TrackStat> = {};
    for (const item of entries.slice(0, maxTracks)) {
      trimmed[item.key] = item;
    }
    bucket.tracks = trimmed;
  }
}

function pruneBucketMap(
  map: Record<string, WrappedPeriodBucket>,
  maxKeys: number
): Record<string, WrappedPeriodBucket> {
  const keys = Object.keys(map);
  if (keys.length <= maxKeys) return map;
  keys.sort((a, b) => b.localeCompare(a));
  const kept: Record<string, WrappedPeriodBucket> = {};
  for (const k of keys.slice(0, maxKeys)) {
    kept[k] = map[k];
  }
  return kept;
}

export function computeListeningStreak(
  daily: Record<string, WrappedPeriodBucket>
): { current: number; activeDays: number } {
  const activeSet = new Set<string>();
  for (const [k, b] of Object.entries(daily)) {
    if (b.totalSeconds > 0 || Object.keys(b.tracks).length > 0) {
      activeSet.add(k);
    }
  }
  if (activeSet.size === 0) return { current: 0, activeDays: 0 };

  const cursor = new Date();
  cursor.setHours(12, 0, 0, 0);
  const todayKey = getLocalDateKeys(cursor).dayKey;

  if (!activeSet.has(todayKey)) {
    cursor.setDate(cursor.getDate() - 1);
    if (!activeSet.has(getLocalDateKeys(cursor).dayKey)) {
      return { current: 0, activeDays: activeSet.size };
    }
  }

  let current = 0;
  while (activeSet.has(getLocalDateKeys(cursor).dayKey)) {
    current += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return { current, activeDays: activeSet.size };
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
  const now = new Date();
  const nowMs = now.getTime();
  const hour = now.getHours();
  const { dayKey, monthKey, yearKey } = getLocalDateKeys(now);

  // All-Time
  applyTickToBucket(data, track, deltaSec, isNewPlay, hour, nowMs, MAX_TRACK_STATS_ALL);

  // Daily
  if (!data.daily[dayKey]) data.daily[dayKey] = emptyBucket();
  applyTickToBucket(
    data.daily[dayKey],
    track,
    deltaSec,
    isNewPlay,
    hour,
    nowMs,
    MAX_TRACK_STATS_DAY
  );
  data.daily = pruneBucketMap(data.daily, MAX_DAILY_BUCKETS);

  // Monthly
  if (!data.monthly[monthKey]) data.monthly[monthKey] = emptyBucket();
  applyTickToBucket(
    data.monthly[monthKey],
    track,
    deltaSec,
    isNewPlay,
    hour,
    nowMs,
    MAX_TRACK_STATS_MONTH
  );
  data.monthly = pruneBucketMap(data.monthly, MAX_MONTHLY_BUCKETS);

  // Yearly
  if (!data.yearly[yearKey]) data.yearly[yearKey] = emptyBucket();
  applyTickToBucket(
    data.yearly[yearKey],
    track,
    deltaSec,
    isNewPlay,
    hour,
    nowMs,
    MAX_TRACK_STATS_YEAR
  );

  try {
    localStorage.setItem(WRAPPED_KEY, JSON.stringify(data));
  } catch {
    // Retry once with slimmer daily history if quota is tight
    try {
      data.daily = pruneBucketMap(data.daily, 14);
      localStorage.setItem(WRAPPED_KEY, JSON.stringify(data));
    } catch {
      // ignore storage quota errors
    }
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
    if (!all || typeof all !== "object" || Array.isArray(all)) return [];
    const items = all[trackKey];
    if (!Array.isArray(items)) return [];
    return items
      .filter(
        (b): b is BookmarkItem =>
          Boolean(b && typeof b.id === "string" && typeof b.time === "number" && isFinite(b.time))
      )
      .sort((a, b) => a.time - b.time);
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
