import { useEffect, useState } from "react";
import {
  Disc3,
  Image as ImageIcon,
  Minimize2,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Sparkles,
} from "lucide-react";
import { ParsedLyrics } from "../utils/lyricsParser";
import { LyricsPanel } from "./LyricsPanel";
import { AudioVisualizer, VinylDisc } from "./AudioVisualizer";

interface DeskModeProps {
  track: {
    title: string;
    artist: string;
    album?: string;
    art?: string;
  } | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  lyrics: ParsedLyrics | null;
  loadingLyrics: boolean;
  accent?: [number, number, number];
  onTogglePlay: () => void;
  onNext: () => void;
  onPrev: () => void;
  onSeek: (sec: number) => void;
  onClose: () => void;
  onOpenPoster: (lines: string[]) => void;
}

function formatTime(sec: number): string {
  if (!isFinite(sec) || sec < 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export function DeskMode({
  track,
  isPlaying,
  currentTime,
  duration,
  lyrics,
  loadingLyrics,
  accent = [120, 185, 255],
  onTogglePlay,
  onNext,
  onPrev,
  onSeek,
  onClose,
  onOpenPoster,
}: DeskModeProps) {
  const [now, setNow] = useState(() => new Date());
  const [vinylMode, setVinylMode] = useState(false);

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const timeStr = now.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
  const dateStr = now.toLocaleDateString([], {
    weekday: "short",
    day: "numeric",
    month: "short",
  });

  const hasLyrics = (lyrics?.lines?.length ?? 0) > 0;

  return (
    <div className="fixed inset-0 z-30 flex flex-col justify-between px-10 pb-8 pt-10 backdrop-blur-[2px]">
      <div
        data-tauri-drag-region
        className="flex items-start justify-between pl-14"
      >
        <div className="flex items-center gap-2">
          <button
            onClick={onClose}
            className="flex items-center gap-1.5 rounded-full border border-white/15 bg-black/25 px-3.5 py-1.5 text-xs font-medium text-white/80 backdrop-blur-xl transition hover:bg-white/20 hover:text-white"
          >
            <Minimize2 className="h-3.5 w-3.5" />
            <span>Exit Desk Mode</span>
          </button>
          <button
            onClick={() => setVinylMode((v) => !v)}
            className={`flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium backdrop-blur-xl transition ${
              vinylMode
                ? "border-white/40 bg-white text-black"
                : "border-white/15 bg-black/25 text-white/80 hover:bg-white/20 hover:text-white"
            }`}
          >
            {vinylMode ? (
              <>
                <ImageIcon className="h-3.5 w-3.5" />
                <span>Cover Art</span>
              </>
            ) : (
              <>
                <Disc3 className="h-3.5 w-3.5" />
                <span>Vinyl Mode</span>
              </>
            )}
          </button>
          {hasLyrics && (
            <button
              onClick={() => {
                const sample = (lyrics?.lines || []).slice(0, 3).map((l) => l.text);
                onOpenPoster(sample);
              }}
              className="flex items-center gap-1.5 rounded-full border border-white/15 bg-black/25 px-3.5 py-1.5 text-xs font-medium text-white/80 backdrop-blur-xl transition hover:bg-white/20 hover:text-white"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>Poster</span>
            </button>
          )}
        </div>

        <div className="text-right">
          <p className="text-4xl font-semibold tracking-tight tabular-nums text-white/90 drop-shadow-md">
            {timeStr}
          </p>
          <p className="text-xs font-medium tracking-widest text-white/55 uppercase">
            {dateStr}
          </p>
        </div>
      </div>

      <div
        className={`mx-auto grid min-h-0 w-full max-w-6xl flex-1 items-center gap-12 py-4 ${
          hasLyrics || loadingLyrics
            ? "grid-cols-1 lg:grid-cols-[380px_1fr]"
            : "grid-cols-1"
        }`}
      >
        <div className="flex flex-col items-center text-center">
          {vinylMode ? (
            <VinylDisc
              coverUrl={track?.art}
              isPlaying={isPlaying}
              size={290}
              accent={accent}
            />
          ) : (
            <div
              className={`aspect-square w-72 overflow-hidden rounded-[32px] border border-white/20 bg-white/10 shadow-[0_36px_90px_rgba(0,0,0,0.6)] transition-transform duration-700 sm:w-80 ${
                isPlaying ? "scale-100" : "scale-[0.93]"
              }`}
            >
              {track?.art ? (
                <img
                  src={track.art}
                  alt={track.title}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center">
                  <Disc3 className="h-24 w-24 text-white/30" />
                </div>
              )}
            </div>
          )}

          <div className="mt-4 w-full max-w-[290px] opacity-85">
            <AudioVisualizer
              isPlaying={isPlaying}
              accent={accent}
              height={34}
              bars={32}
            />
          </div>

          <h1 className="mt-3 max-w-sm truncate text-2xl font-bold tracking-tight text-white drop-shadow">
            {track?.title || "Wav Desk Mode"}
          </h1>
          <p className="mt-1 max-w-xs truncate text-sm text-white/65">
            {track?.artist || "Play any song to illuminate the canvas"}
          </p>

          <div className="mt-5 w-full max-w-xs opacity-75 transition-opacity hover:opacity-100">
            <input
              type="range"
              min={0}
              max={duration || 100}
              step={0.5}
              value={currentTime}
              onChange={(e) => onSeek(Number(e.target.value))}
              className="dh-slider w-full"
            />
            <div className="mt-1 flex justify-between text-[11px] tabular-nums text-white/55">
              <span>{formatTime(currentTime)}</span>
              <span>{formatTime(duration)}</span>
            </div>

            <div className="mt-4 flex items-center justify-center gap-7">
              <button
                onClick={onPrev}
                className="text-white/80 transition hover:scale-110 hover:text-white"
              >
                <SkipBack className="h-6 w-6 fill-current" />
              </button>
              <button
                onClick={onTogglePlay}
                className="flex h-13 w-13 items-center justify-center rounded-full bg-white text-black shadow-2xl transition hover:scale-105"
              >
                {isPlaying ? (
                  <Pause className="h-6 w-6 fill-current" />
                ) : (
                  <Play className="ml-0.5 h-6 w-6 fill-current" />
                )}
              </button>
              <button
                onClick={onNext}
                className="text-white/80 transition hover:scale-110 hover:text-white"
              >
                <SkipForward className="h-6 w-6 fill-current" />
              </button>
            </div>
          </div>
        </div>

        {(hasLyrics || loadingLyrics) && (
          <div className="h-full max-h-[68vh] min-h-0 overflow-hidden">
            <LyricsPanel
              lyrics={lyrics}
              loading={loadingLyrics}
              currentTime={currentTime}
              isPlaying={isPlaying}
              onSeek={onSeek}
              onOpenPoster={onOpenPoster}
              large
            />
          </div>
        )}
      </div>

      <p className="text-center text-[11px] tracking-widest text-white/30 uppercase">
        Space to play/pause · Esc to exit
      </p>
    </div>
  );
}
