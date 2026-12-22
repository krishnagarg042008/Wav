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

  const wrapped = loadWrapped();
  const ytHistory = Object.values(wrapped.tracks)
    .filter((t) => t.key.startsWith("yt:"))
    .sort((a, b) => b.lastPlayed - a.lastPlayed);

  const seed =
    ytHistory.length > 0
      ? ytHistory[Math.floor(Math.random() * Math.min(5, ytHistory.length))]
      : null;

  const tod = getTimeOfDayConfig();
  const todQuery = tod.queries[Math.floor(Math.random() * tod.queries.length)];
  const randomQuery =
    DISCOVERY_POOLS[Math.floor(Math.random() * DISCOVERY_POOLS.length)];

  const [tasteRes, todRes, discRes, homeRes] = await Promise.allSettled([
    seed
      ? invoke<RawMusicTrack[]>("get_up_next", { videoId: seed.key.slice(3) })
      : Promise.resolve<RawMusicTrack[]>([]),
    invoke<RawMusicTrack[]>("search_yt_music", { query: todQuery }),
    invoke<RawMusicTrack[]>("search_yt_music", { query: randomQuery }),
    invoke<RawMusicTrack[]>("get_yt_music_home"),
  ]);

  if (seed && tasteRes.status === "fulfilled" && tasteRes.value.length > 0) {
    const clean = shuffle(dedupe(tasteRes.value, usedIds)).slice(0, 10);
    clean.forEach((t) => usedIds.add(t.id));
    if (clean.length > 0) {
      sections.push({
        id: "taste-mix",
        eyebrow: `Inspired by ${seed.artist}`,
        title: `More Like "${seed.title}"`,
        tracks: clean,
      });
    }
  }

  if (todRes.status === "fulfilled" && todRes.value.length > 0) {
    const clean = shuffle(dedupe(todRes.value, usedIds)).slice(0, 10);
    clean.forEach((t) => usedIds.add(t.id));
    if (clean.length > 0) {
      sections.push({
        id: "tod-mix",
        eyebrow: tod.eyebrow,
        title: tod.title,
        tracks: clean,
      });
    }
  }

  const combined: RawMusicTrack[] = [];
  if (discRes.status === "fulfilled") combined.push(...discRes.value);
  if (homeRes.status === "fulfilled") combined.push(...homeRes.value);

  const cleanQuick = shuffle(dedupe(combined, usedIds)).slice(0, 10);
  if (cleanQuick.length > 0) {
    sections.push({
      id: "quick-picks",
      eyebrow: "Fresh Every Time",
      title: "Quick Picks",
      tracks: cleanQuick,
    });
  }

  return sections;
}
