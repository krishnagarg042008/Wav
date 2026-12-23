import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  Check,
  Languages,
  Loader2,
  Minus,
  Music2,
  Plus,
  Search,
  Sparkles,
  Wrench,
  X,
} from "lucide-react";
import {
  getActiveLyricIndex,
  LyricLine,
  ParsedLyrics,
  parseLyrics,
} from "../utils/lyricsParser";
import {
  hasDevanagari,
  hasGurmukhi,
  indicToHinglish,
} from "../utils/transliterate";

interface LyricCandidate {
  id: string;
  source: string;
  track_name: string;
  artist_name: string;
  album_name: string;
  duration: number;
  synced_lyrics?: string | null;
  plain_lyrics?: string | null;
}

interface LyricsPanelProps {
  lyrics: ParsedLyrics | null;
  loading: boolean;
  currentTime: number;
  isPlaying: boolean;
  isBuffering?: boolean;
  trackTitle?: string;
  trackArtist?: string;
  onSeek: (sec: number) => void;
  onOpenPoster: (selectedLines: string[]) => void;
  onSelectOverride?: (parsed: ParsedLyrics) => void;
  large?: boolean;
}

type LyricMode = "original" | "hinglish" | "hindi";

function formatDur(sec: number): string {
  if (!isFinite(sec) || sec <= 0) return "--:--";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function LiquidKineticLine({
  text,
  startTime,
  endTime,
  anchorTimeRef,
  anchorPerfRef,
  syncOffset,
  currentTime,
  clockRunning,
  large,
}: {
  text: string;
  startTime: number;
  endTime: number;
  anchorTimeRef: { current: number };
  anchorPerfRef: { current: number };
  syncOffset: number;
  currentTime: number;
  clockRunning: boolean;
  large?: boolean;
}) {
  const wordTiming = useMemo(() => {
    const words = text.split(/\s+/).filter(Boolean);
    const weights = words.map((w) => Math.max(2, w.length + 1));
    const total = weights.reduce((a, b) => a + b, 0) || 1;
    let acc = 0;
    return words.map((word, idx) => {
      const start = acc / total;
      acc += weights[idx];
      const end = acc / total;
      return { word, start, end };
    });
  }, [text]);

  const wrapRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const fillRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const lastPctsRef = useRef<number[]>([]);

  const applyProgress = (nowSec: number) => {
    const effectiveSpan = Math.max(0.7, Math.min(endTime - startTime, 8.5));
    const lineProgress = Math.max(0, Math.min(1, (nowSec - startTime) / effectiveSpan));
    for (let i = 0; i < wordTiming.length; i++) {
      const fillEl = fillRefs.current[i];
      const wrapEl = wrapRefs.current[i];
      if (!fillEl || !wrapEl) continue;
      const { start, end } = wordTiming[i];
      const span = Math.max(0.01, end - start);
      const fill = Math.max(0, Math.min(1, (lineProgress - start) / span));
      const pct = Math.round(fill * 100);
      if (lastPctsRef.current[i] === pct) continue;
      lastPctsRef.current[i] = pct;
      const rightInset = pct >= 100 ? -5 : 100 - pct;
      fillEl.style.clipPath = `inset(-25% ${rightInset}% -25% -5%)`;
      wrapEl.style.transform = `translate3d(0, ${(-1.8 * fill).toFixed(2)}px, 0)`;
    }
    return lineProgress;
  };

  useEffect(() => {
    lastPctsRef.current = new Array(wordTiming.length).fill(-1);
  }, [wordTiming]);

  useEffect(() => {
    const getNowSec = () => {
      const elapsed = clockRunning ? (performance.now() - anchorPerfRef.current) / 1000 : 0;
      return anchorTimeRef.current + elapsed + syncOffset + 0.12;
    };

    applyProgress(getNowSec());
    if (!clockRunning) return;

    let rafId = 0;
    const tick = () => {
      if (!document.hidden) {
        const p = applyProgress(getNowSec());
        if (p >= 1) return;
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [wordTiming, startTime, endTime, syncOffset, clockRunning, anchorTimeRef, anchorPerfRef]);

  useEffect(() => {
    if (!clockRunning) {
      applyProgress(currentTime + syncOffset + 0.12);
    }
  }, [currentTime, syncOffset, clockRunning, startTime, endTime, wordTiming]);

  return (
    <span
      className={`inline-block leading-snug font-bold tracking-tight ${
        large ? "text-3xl sm:text-4xl" : "text-[21px]"
      }`}
    >
      {wordTiming.map(({ word }, idx) => (
        <span
          key={idx}
          ref={(el) => {
            wrapRefs.current[idx] = el;
          }}
          className="relative inline-block"
          style={{
            marginRight: idx < wordTiming.length - 1 ? "0.28em" : 0,
          }}
        >
          <span className="text-white/35">{word}</span>
          <span
            ref={(el) => {
              fillRefs.current[idx] = el;
            }}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 select-none text-white"
            style={{
              clipPath: "inset(-25% 100% -25% -5%)",
              textShadow: "0 0 14px rgba(255,255,255,0.28)",
            }}
          >
            {word}
          </span>
        </span>
      ))}
    </span>
  );
}

export function LyricsPanel({
  lyrics,
  loading,
  currentTime,
  isPlaying,
  isBuffering = false,
  trackTitle = "",
  trackArtist = "",
  onSeek,
  onOpenPoster,
  onSelectOverride,
  large = false,
}: LyricsPanelProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const lineRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const userScrollUntilRef = useRef<number>(0);
  const lyricSessionRef = useRef<number>(0);
  const fixReqRef = useRef<number>(0);

  const anchorTimeRef = useRef<number>(currentTime);
  const anchorPerfRef = useRef<number>(performance.now());
  const [activeIdx, setActiveIdx] = useState<number>(-1);
  const [syncOffset, setSyncOffset] = useState<number>(0);

  const [lyricMode, setLyricMode] = useState<LyricMode>("original");
  const [hindiLines, setHindiLines] = useState<string[] | null>(null);
  const [hinglishLines, setHinglishLines] = useState<string[] | null>(null);
  const [translating, setTranslating] = useState(false);

  const [selectMode, setSelectMode] = useState(false);
  const [selectedIndices, setSelectedIndices] = useState<number[]>([]);

  // Manual Fix / Switch Lyrics Picker
  const [fixOpen, setFixOpen] = useState(false);
  const [fixQuery, setFixQuery] = useState("");
  const [fixLoading, setFixLoading] = useState(false);
  const [candidates, setCandidates] = useState<LyricCandidate[]>([]);

  const lines: LyricLine[] = lyrics?.lines ?? [];
  const isSynced = lyrics?.isSynced ?? false;

  useEffect(() => {
    lyricSessionRef.current += 1;
    lineRefs.current = [];
    setSelectMode(false);
    setSelectedIndices([]);
    setSyncOffset(0);
    setHindiLines(null);
    setHinglishLines(null);
    setTranslating(false);
    setLyricMode("original");
    setFixOpen(false);
  }, [lyrics]);

  const runCandidateSearch = async (q: string) => {
    const trimmed = q.trim();
    if (!trimmed) return;
    const reqId = ++fixReqRef.current;
    setFixLoading(true);
    try {
      const res = await invoke<LyricCandidate[]>("search_lyrics_candidates", {
        query: trimmed,
      });
      if (fixReqRef.current === reqId) setCandidates(res);
    } catch {
      if (fixReqRef.current === reqId) setCandidates([]);
    } finally {
      if (fixReqRef.current === reqId) setFixLoading(false);
    }
  };

  const openFixPicker = () => {
    const cleanDefault = `${trackTitle.replace(/\(.*?\)|\[.*?\]/g, "").trim()}`;
    setFixQuery(cleanDefault);
    setFixOpen(true);
    runCandidateSearch(cleanDefault);
  };

  const switchLyricMode = async (mode: LyricMode) => {
    setLyricMode(mode);
    if (mode === "original" || lines.length === 0) return;
    const session = lyricSessionRef.current;
    const rawTexts = lines.map((l) => l.text);
    const sample = rawTexts.slice(0, 6).join(" ");
    const isIndic = hasDevanagari(sample) || hasGurmukhi(sample);

    if (mode === "hinglish") {
      if (hinglishLines) return;
      if (isIndic) {
        setHinglishLines(rawTexts.map(indicToHinglish));
        return;
      }
      setTranslating(true);
      try {
        const hi =
          hindiLines ||
          (await invoke<string[]>("translate_lyrics", {
            lines: rawTexts,
            target: "hi",
          }));
        if (lyricSessionRef.current !== session) return;
        setHindiLines(hi);
        setHinglishLines(hi.map(indicToHinglish));
      } catch {
        if (lyricSessionRef.current === session) setHinglishLines(rawTexts);
      } finally {
        if (lyricSessionRef.current === session) setTranslating(false);
      }
      return;
    }

    if (mode === "hindi") {
      if (hindiLines) return;
      if (hasDevanagari(sample)) {
        setHindiLines(rawTexts);
        return;
      }
      setTranslating(true);
      try {
        const hi = await invoke<string[]>("translate_lyrics", {
          lines: rawTexts,
          target: "hi",
        });
        if (lyricSessionRef.current !== session) return;
        setHindiLines(hi);
      } catch {
        if (lyricSessionRef.current === session) setHindiLines(rawTexts);
      } finally {
        if (lyricSessionRef.current === session) setTranslating(false);
      }
    }
  };

  const clockRunning = isPlaying && !isBuffering;

  useEffect(() => {
    const now = performance.now();
    const predicted = clockRunning
      ? anchorTimeRef.current + (now - anchorPerfRef.current) / 1000
      : anchorTimeRef.current;

    let refTime = predicted;
    if (!clockRunning || Math.abs(currentTime - predicted) > 0.28) {
      anchorTimeRef.current = currentTime;
      anchorPerfRef.current = now;
      refTime = currentTime;
    }
    const nextIdx = getActiveLyricIndex(lines, refTime + syncOffset, isSynced);
    setActiveIdx((prev) => (prev === nextIdx ? prev : nextIdx));
  }, [currentTime, clockRunning, lines, isSynced, syncOffset]);

  useEffect(() => {
    if (!clockRunning || !isSynced || lines.length === 0 || fixOpen) return;
    const id = window.setInterval(() => {
      if (document.hidden) return;
      const elapsed = (performance.now() - anchorPerfRef.current) / 1000;
      const nextIdx = getActiveLyricIndex(
        lines,
        anchorTimeRef.current + elapsed + syncOffset,
        isSynced
      );
      setActiveIdx((prev) => (prev === nextIdx ? prev : nextIdx));
    }, 90);
    return () => window.clearInterval(id);
  }, [clockRunning, isSynced, lines, syncOffset, fixOpen]);

  useEffect(() => {
    if (!isSynced || activeIdx < 0 || selectMode || fixOpen) return;
    if (Date.now() < userScrollUntilRef.current) return;

    const container = containerRef.current;
    const el = lineRefs.current[activeIdx];
    if (!container || !el) return;

    const targetTop =
      el.offsetTop - container.clientHeight * 0.4 + el.clientHeight / 2;
    const clampedTarget = Math.max(
      0,
      Math.min(targetTop, container.scrollHeight - container.clientHeight)
    );
    const startTop = container.scrollTop;
    const diff = clampedTarget - startTop;
    if (Math.abs(diff) < 3) return;

    const startPerf = performance.now();
    const durationMs = 460;
    let raf = 0;

    const animateScroll = (now: number) => {
      if (Date.now() < userScrollUntilRef.current) return;
      const p = Math.min(1, (now - startPerf) / durationMs);
      const eased = 1 - Math.pow(1 - p, 3);
      container.scrollTop = startTop + diff * eased;
      if (p < 1) raf = requestAnimationFrame(animateScroll);
    };

    raf = requestAnimationFrame(animateScroll);
    return () => cancelAnimationFrame(raf);
  }, [activeIdx, isSynced, selectMode, fixOpen]);

  const getDisplayText = (idx: number): string => {
    const orig = lines[idx]?.text || "";
    if (lyricMode === "hinglish" && hinglishLines?.[idx]) {
      return hinglishLines[idx];
    }
    return orig;
  };

  const getHindiSubtitle = (idx: number): string | null => {
    if (lyricMode !== "hindi" || !hindiLines?.[idx]) return null;
    if (hindiLines[idx].trim() === lines[idx]?.text.trim()) return null;
    return hindiLines[idx];
  };

  const toggleLineSelect = (idx: number) => {
    setSelectedIndices((prev) => {
      if (prev.includes(idx)) return prev.filter((i) => i !== idx);
      if (prev.length >= 4) return [...prev.slice(1), idx];
      return [...prev, idx].sort((a, b) => a - b);
    });
  };

  const handleQuickPoster = () => {
    if (selectedIndices.length > 0) {
      const picked = [...selectedIndices]
        .sort((a, b) => a - b)
        .map((i) =>
          lyricMode === "hindi" && hindiLines?.[i]
            ? hindiLines[i]
            : getDisplayText(i)
        )
        .filter(Boolean);
      onOpenPoster(picked);
      setSelectMode(false);
      setSelectedIndices([]);
      return;
    }
    const start = Math.max(0, activeIdx >= 0 ? activeIdx : 0);
    const picked = lines
      .slice(start, start + 3)
      .map((_, offset) => getDisplayText(start + offset));
    onOpenPoster(picked);
  };

  // Manual Fix Picker View
  if (fixOpen && !large) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <Wrench className="h-3.5 w-3.5 text-white/80" />
            <span className="text-xs font-semibold">Pick Exact Lyrics</span>
          </div>
          <button
            onClick={() => setFixOpen(false)}
            className="rounded-full bg-white/10 p-1 text-white/70 hover:bg-white/20 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            runCandidateSearch(fixQuery);
          }}
          className="mb-3 flex gap-1.5"
        >
          <div className="relative flex flex-1 items-center">
            <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-white/45" />
            <input
              type="text"
              value={fixQuery}
              onChange={(e) => setFixQuery(e.target.value)}
              placeholder="Song name + singer..."
              className="w-full rounded-xl border border-white/15 bg-black/30 py-1.5 pl-8 pr-3 text-xs text-white placeholder-white/40 outline-none focus:border-white/35"
            />
          </div>
          <button
            type="submit"
            className="rounded-xl bg-white px-3 py-1.5 text-xs font-semibold text-black"
          >
            Find
          </button>
        </form>

        <div className="dh-scroll flex-1 space-y-1.5 overflow-y-auto pr-1">
          {fixLoading ? (
            <div className="flex h-40 items-center justify-center">
              <Loader2 className="h-5 w-5 animate-spin text-white/60" />
            </div>
          ) : candidates.length === 0 ? (
            <p className="py-12 text-center text-xs text-white/45">
              Koi match nahi mila — sirf song ka short naam try karo (jaise "{trackTitle.split(" ")[0]}").
            </p>
          ) : (
            candidates.map((c) => {
              const synced = Boolean(c.synced_lyrics);
              return (
                <button
                  key={`${c.id}-${c.track_name}`}
                  onClick={() => {
                    const parsed = parseLyrics(
                      c.synced_lyrics,
                      c.plain_lyrics,
                      `${c.source} · ${c.artist_name}`
                    );
                    onSelectOverride?.(parsed);
                    setFixOpen(false);
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-2xl border border-white/10 bg-white/[0.05] p-2.5 text-left transition hover:border-white/25 hover:bg-white/15"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold text-white">
                      {c.track_name}
                    </p>
                    <p className="truncate text-[11px] text-white/55">
                      {c.artist_name}
                      {c.album_name ? ` · ${c.album_name}` : ""}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[9px] font-bold uppercase ${
                        synced
                          ? "bg-emerald-400/20 text-emerald-200"
                          : "bg-white/10 text-white/60"
                      }`}
                    >
                      {c.source} · {synced ? "Synced" : "Plain"}
                    </span>
                    <span className="text-[10px] tabular-nums text-white/45">
                      {formatDur(c.duration)}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-white/55">
        <Loader2 className="h-6 w-6 animate-spin" />
        <p className="text-xs tracking-wide">Finding verified lyrics...</p>
      </div>
    );
  }

  if (!lyrics || lines.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center px-6 text-center text-white/45">
        <Music2 className="mb-3 h-8 w-8 opacity-40" />
        <p className="text-sm font-medium text-white/70">Lyrics not found</p>
        <p className="mt-1 text-xs">
          {trackArtist
            ? "Auto-match me koi verified version nahi mila."
            : "Koi gaana chalao."}
        </p>
        {!large && onSelectOverride && trackTitle && (
          <button
            onClick={openFixPicker}
            className="mt-4 flex items-center gap-1.5 rounded-full border border-white/20 bg-white/15 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-white/25"
          >
            <Search className="h-3.5 w-3.5" />
            <span>Search Manually</span>
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Top Bar: Original / Hinglish / Hindi + Sync Offset + Fix + Poster */}
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex items-center gap-1 rounded-full border border-white/12 bg-white/[0.06] p-0.5">
          <Languages className="ml-1.5 h-3 w-3 text-white/55" />
          {(
            [
              ["original", "Original"],
              ["hinglish", "Hinglish"],
              ["hindi", "Hindi"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              onClick={() => switchLyricMode(key)}
              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold transition ${
                lyricMode === key
                  ? "bg-white text-black shadow-sm"
                  : "text-white/70 hover:text-white"
              }`}
            >
              {label}
            </button>
          ))}
          {translating && (
            <Loader2 className="mr-1.5 h-3 w-3 animate-spin text-white/75" />
          )}
        </div>

        {!large && (
          <div className="flex items-center gap-1">
            {isSynced && (
              <div className="flex items-center gap-0.5 rounded-full border border-white/10 bg-white/[0.05] px-1 py-0.5 text-[10px] text-white/70">
                <button
                  onClick={() =>
                    setSyncOffset((o) => Number((o - 0.25).toFixed(2)))
                  }
                  className="rounded-full p-0.5 hover:bg-white/15 hover:text-white"
                >
                  <Minus className="h-2.5 w-2.5" />
                </button>
                <button
                  onClick={() => setSyncOffset(0)}
                  className="px-0.5 tabular-nums hover:text-white"
                >
                  {syncOffset === 0
                    ? "0s"
                    : `${syncOffset > 0 ? "+" : ""}${syncOffset.toFixed(1)}`}
                </button>
                <button
                  onClick={() =>
                    setSyncOffset((o) => Number((o + 0.25).toFixed(2)))
                  }
                  className="rounded-full p-0.5 hover:bg-white/15 hover:text-white"
                >
                  <Plus className="h-2.5 w-2.5" />
                </button>
              </div>
            )}

            {onSelectOverride && (
              <button
                onClick={openFixPicker}
                title="Wrong or unsynced lyrics? Pick another match"
                className="flex items-center gap-1 rounded-full border border-white/15 bg-white/[0.07] px-2 py-1 text-[10px] font-medium text-white/80 transition hover:bg-white/20"
              >
                <Wrench className="h-2.5 w-2.5" />
                <span>Fix</span>
              </button>
            )}

            {selectMode ? (
              <>
                <button
                  onClick={handleQuickPoster}
                  disabled={selectedIndices.length === 0}
                  className="flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[10px] font-semibold text-black transition hover:opacity-90 disabled:opacity-40"
                >
                  <Sparkles className="h-3 w-3" />
                  <span>({selectedIndices.length})</span>
                </button>
                <button
                  onClick={() => {
                    setSelectMode(false);
                    setSelectedIndices([]);
                  }}
                  className="rounded-full bg-white/10 p-1 text-white/70 hover:bg-white/20 hover:text-white"
                >
                  <X className="h-3 w-3" />
                </button>
              </>
            ) : (
              <button
                onClick={() => setSelectMode(true)}
                className="flex items-center gap-1 rounded-full border border-white/15 bg-white/[0.08] px-2 py-1 text-[10px] font-medium text-white/85 transition hover:bg-white/[0.18]"
              >
                <Sparkles className="h-2.5 w-2.5" />
                <span>Poster</span>
              </button>
            )}
          </div>
        )}
      </div>

      {!large && isSynced && (
        <div className="mb-1.5 flex items-center justify-between px-1 text-[10px] text-white/45">
          <span>Synced via {lyrics.source}</span>
        </div>
      )}

      {/* Subtle status badge if plain / unsynced */}
      {!large && !isSynced && (
        <div className="mb-2 flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.04] px-3 py-1.5 text-[11px] text-white/65">
          <span>Unsynced ({lyrics.source})</span>
          {onSelectOverride && (
            <button
              onClick={openFixPicker}
              className="font-semibold text-white underline-offset-2 hover:underline"
            >
              Find Synced
            </button>
          )}
        </div>
      )}

      {selectMode && (
        <div className="mb-2 rounded-xl border border-white/15 bg-white/10 px-3 py-1.5 text-[11px] text-white/85">
          Koi bhi 1 se 4 lines par click karo poster banane ke liye.
        </div>
      )}

      <div
        ref={containerRef}
        onWheel={() => {
          userScrollUntilRef.current = Date.now() + 4500;
        }}
        className={`dh-no-scroll relative flex-1 overflow-y-auto pr-2 ${
          large ? "space-y-7 py-24" : "space-y-4 py-14"
        }`}
      >
        {lines.map((line, idx) => {
          const isActive = isSynced && idx === activeIdx;
          const isPast = isSynced && activeIdx >= 0 && idx < activeIdx;
          const isSelected = selectedIndices.includes(idx);
          const dist = activeIdx >= 0 ? Math.abs(idx - activeIdx) : 0;
          const mainText = getDisplayText(idx);
          const hiSub = getHindiSubtitle(idx);

          return (
            <button
              key={`${line.time}-${idx}`}
              ref={(el) => {
                lineRefs.current[idx] = el;
              }}
              onClick={() => {
                if (selectMode) {
                  toggleLineSelect(idx);
                } else if (isSynced && line.time >= 0) {
                  onSeek(Math.max(0, line.time - syncOffset));
                }
              }}
              className={`group flex w-full items-start gap-2.5 rounded-2xl text-left transition-all duration-500 ease-out ${
                selectMode
                  ? isSelected
                    ? "border border-white/35 bg-white/18 px-3.5 py-2.5"
                    : "border border-transparent px-3.5 py-2 hover:bg-white/[0.08]"
                  : "px-2 py-1 hover:opacity-100"
              }`}
              style={
                selectMode
                  ? undefined
                  : {
                      opacity: isActive
                        ? 1
                        : isSynced
                        ? Math.max(0.22, 0.56 - dist * 0.08)
                        : 0.84,
                      transform: isActive
                        ? "scale(1.02) translate3d(2px, 0, 0)"
                        : "scale(0.985) translate3d(0, 0, 0)",
                      transformOrigin: "left center",
                    }
              }
            >
              {selectMode && (
                <span
                  className={`mt-1 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                    isSelected
                      ? "border-white bg-white text-black"
                      : "border-white/35"
                  }`}
                >
                  {isSelected && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                </span>
              )}

              <div className="min-w-0 flex-1">
                {isActive && !selectMode ? (
                  <LiquidKineticLine
                    text={mainText}
                    startTime={line.time}
                    endTime={line.endTime}
                    anchorTimeRef={anchorTimeRef}
                    anchorPerfRef={anchorPerfRef}
                    syncOffset={syncOffset}
                    currentTime={currentTime}
                    clockRunning={clockRunning}
                    large={large}
                  />
                ) : (
                  <span
                    className={`block leading-snug font-semibold tracking-tight transition-colors duration-300 group-hover:text-white ${
                      large ? "text-2xl sm:text-3xl" : "text-[17px]"
                    } ${isPast ? "text-white/48" : "text-white/78"}`}
                  >
                    {mainText}
                  </span>
                )}

                {hiSub && (
                  <span
                    className={`mt-1 block leading-snug font-medium ${
                      large ? "text-lg" : "text-xs"
                    } ${isActive ? "text-amber-200/95" : "text-white/50"}`}
                  >
                    {hiSub}
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
