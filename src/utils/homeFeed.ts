import { invoke } from "@tauri-apps/api/core";
import { loadWrapped } from "./statsStore";

export interface RawMusicTrack {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: string;
  thumbnail: string;
}

export interface HomeSection {
  id: string;
  eyebrow: string;
  title: string;
  tracks: RawMusicTrack[];
}

function shuffle<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function dedupe(tracks: RawMusicTrack[], excludeIds = new Set<string>()): RawMusicTrack[] {
  const seen = new Set<string>(excludeIds);
  const out: RawMusicTrack[] = [];
  for (const t of tracks) {
    if (!t.id || seen.has(t.id)) continue;
    seen.add(t.id);
    out.push(t);
  }
  return out;
}

function getTimeOfDayConfig(): { eyebrow: string; title: string; queries: string[] } {
  const hr = new Date().getHours();
  if (hr >= 5 && hr < 12) {
    return {
      eyebrow: "Morning Energy",
      title: "Fresh Morning Mix",
      queries: [
        "peaceful morning hindi acoustic songs",
        "feel good indie india songs",
        "fresh bollywood soulful morning songs",
        "coke studio india best tracks",
      ],
    };
  }
  if (hr >= 12 && hr < 17) {
    return {
      eyebrow: "Afternoon Flow",
      title: "Focus & Groove",
      queries: [
        "trending indian pop songs 2025 2026",
        "top punjabi chill groove songs",
        "bollywood upbeat drive songs",
        "desi hip hop melodic tracks",
      ],
    };
  }
  if (hr >= 17 && hr < 22) {
    return {
      eyebrow: "Golden Hour",
      title: "Evening Drive & Hits",
      queries: [
        "top punjabi hits diljit karan aujla ap dhillon",
        "best bollywood sunset drive songs",
        "top viral hindi romantic hits",
        "hindi sufi modern rock hits",
      ],
    };
  }
  return {
    eyebrow: "After Hours",
    title: "Late Night Drift",
    queries: [
      "late night hindi lofi slow reverb songs",
      "midnight soulful arijit pritams songs",
      "chill punjabi late night drive songs",
      "indian indie bedroom pop chill songs",
    ],
  };
}

const DISCOVERY_POOLS = [
  "top hindi chartbusters 2026",
  "viral punjabi hits 2026",
  "indian indie acoustic gems",
  "best romantic bollywood hits",
  "modern hindi devotional peaceful songs",
  "desi hip hop top tracks",
  "evergreen 2000s bollywood hits",
  "global pop viral hits 2026",
];

export async function buildDynamicHomeFeed(): Promise<HomeSection[]> {
  const sections: HomeSection[] = [];
  const usedIds = new Set<string>();

  // 1. Taste-Based Section (Built dynamically from your Wrapped listening history!)
  const wrapped = loadWrapped();
  const ytHistory = Object.values(wrapped.tracks)
    .filter((t) => t.key.startsWith("yt:"))
    .sort((a, b) => b.lastPlayed - a.lastPlayed);

  if (ytHistory.length > 0) {
    // Pick a random seed from top 5 recent/favorite tracks so every refresh feels fresh
    const pool = ytHistory.slice(0, Math.min(5, ytHistory.length));
    const seed = pool[Math.floor(Math.random() * pool.length)];
    const seedId = seed.key.slice(3);

    try {
      const radio = await invoke<RawMusicTrack[]>("get_up_next", {
        videoId: seedId,
      });
      const clean = shuffle(dedupe(radio, usedIds)).slice(0, 10);
      clean.forEach((t) => usedIds.add(t.id));
      if (clean.length > 0) {
        sections.push({
          id: "taste-mix",
          eyebrow: `Inspired by ${seed.artist}`,
          title: `More Like "${seed.title}"`,
          tracks: clean,
        });
      }
    } catch {
      // fall through to discovery
    }
  }

  // 2. Time-of-Day Rotating Section
  const tod = getTimeOfDayConfig();
  const todQuery = tod.queries[Math.floor(Math.random() * tod.queries.length)];
  try {
    const res = await invoke<RawMusicTrack[]>("search_yt_music", {
      query: todQuery,
    });
    const clean = shuffle(dedupe(res, usedIds)).slice(0, 10);
    clean.forEach((t) => usedIds.add(t.id));
    if (clean.length > 0) {
      sections.push({
        id: "tod-mix",
        eyebrow: tod.eyebrow,
        title: tod.title,
        tracks: clean,
      });
    }
  } catch {
    // ignore
  }

  // 3. Fresh Discovery Quick Picks (Shuffled random discovery query + YT Music home)
  const randomQuery =
    DISCOVERY_POOLS[Math.floor(Math.random() * DISCOVERY_POOLS.length)];
  try {
    const [discRes, homeRes] = await Promise.allSettled([
      invoke<RawMusicTrack[]>("search_yt_music", { query: randomQuery }),
      invoke<RawMusicTrack[]>("get_yt_music_home"),
    ]);

    const combined: RawMusicTrack[] = [];
    if (discRes.status === "fulfilled") combined.push(...discRes.value);
    if (homeRes.status === "fulfilled") combined.push(...homeRes.value);

    const clean = shuffle(dedupe(combined, usedIds)).slice(0, 10);
    if (clean.length > 0) {
      sections.push({
        id: "quick-picks",
        eyebrow: "Fresh Every Time",
        title: "Quick Picks",
        tracks: clean,
      });
    }
  } catch {
    // ignore
  }

  return sections;
}
