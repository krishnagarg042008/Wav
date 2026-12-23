export interface LyricLine {
  time: number; // seconds, -1 if unsynced
  endTime: number;
  text: string;
}

export interface ParsedLyrics {
  isSynced: boolean;
  lines: LyricLine[];
  source: string;
}

const LRC_LINE_RE = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;

export function parseLyrics(
  syncedRaw?: string | null,
  plainRaw?: string | null,
  source = "LRCLIB"
): ParsedLyrics {
  if (syncedRaw && syncedRaw.trim().length > 0) {
    const parsed: LyricLine[] = [];
    const rawLines = syncedRaw.split(/\r?\n/);

    for (const raw of rawLines) {
      const matches = [...raw.matchAll(LRC_LINE_RE)];
      if (matches.length === 0) continue;

      const text = raw.replace(LRC_LINE_RE, "").trim();
      if (!text) continue;

      for (const m of matches) {
        const min = parseInt(m[1], 10);
        const sec = parseInt(m[2], 10);
        const msStr = (m[3] || "0").padEnd(3, "0").slice(0, 3);
        const ms = parseInt(msStr, 10);
        const time = min * 60 + sec + ms / 1000;
        parsed.push({ time, endTime: time + 4, text });
      }
    }

    parsed.sort((a, b) => a.time - b.time);

    for (let i = 0; i < parsed.length; i++) {
      if (i < parsed.length - 1) {
        parsed[i].endTime = Math.max(parsed[i].time + 0.6, parsed[i + 1].time);
      } else {
        parsed[i].endTime = parsed[i].time + 6;
      }
    }

    if (parsed.length > 0) {
      return { isSynced: true, lines: parsed, source };
    }
  }

  if (plainRaw && plainRaw.trim().length > 0) {
    const lines: LyricLine[] = plainRaw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0)
      .map((text) => ({ time: -1, endTime: -1, text }));

    if (lines.length > 0) {
      return { isSynced: false, lines, source };
    }
  }

  return { isSynced: false, lines: [], source: "None" };
}

export function getActiveLyricIndex(
  lines: LyricLine[],
  currentTime: number,
  isSynced: boolean
): number {
  if (!isSynced || lines.length === 0) return -1;
  // Slight 0.15s anticipation feels tighter and more musical
  const t = currentTime + 0.15;
  let lo = 0;
  let hi = lines.length - 1;
  let active = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].time <= t) {
      active = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return active;
}
