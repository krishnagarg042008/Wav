import { useEffect, useMemo, useState } from "react";
import {
  BarChart3,
  Clock,
  Flame,
  Play,
  RotateCcw,
} from "lucide-react";
import { TrackStat, WrappedData } from "../utils/statsStore";
import { CoverImage } from "./CoverImage";

interface WrappedPanelProps {
  data: WrappedData;
  onReset: () => void;
  onReplayTrack: (stat: TrackStat) => void;
}

function formatTotalTime(sec: number): string {
  const mins = Math.floor(sec / 60);
  if (mins < 60) return `${mins} min`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return `${hrs}h ${rem}m`;
}

export function WrappedPanel({
  data,
  onReset,
  onReplayTrack,
}: WrappedPanelProps) {
  const [confirmReset, setConfirmReset] = useState(false);
  useEffect(() => {
    if (!confirmReset) return;
    const t = window.setTimeout(() => setConfirmReset(false), 3200);
    return () => window.clearTimeout(t);
  }, [confirmReset]);
  const topTracks = useMemo(
    () =>
      Object.values(data.tracks)
        .sort((a, b) => b.seconds - a.seconds)
        .slice(0, 6),
    [data]
  );

  const topArtists = useMemo(() => {
    const map: Record<string, { artist: string; seconds: number; plays: number }> =
      {};
    for (const t of Object.values(data.tracks)) {
      const name = t.artist || "Unknown Artist";
      if (!map[name]) map[name] = { artist: name, seconds: 0, plays: 0 };
      map[name].seconds += t.seconds;
      map[name].plays += t.plays;
    }
    return Object.values(map)
      .sort((a, b) => b.seconds - a.seconds)
      .slice(0, 5);
  }, [data]);

  const peakHour = useMemo(() => {
    let maxIdx = 0;
    let maxVal = 0;
    data.hours.forEach((v, idx) => {
      if (v > maxVal) {
        maxVal = v;
        maxIdx = idx;
      }
    });
    return maxVal > 0 ? maxIdx : null;
  }, [data.hours]);

  const vibeTag = useMemo(() => {
    if (peakHour === null) return "Fresh Canvas";
    if (peakHour >= 0 && peakHour < 5) return "Nocturnal Audiophile";
    if (peakHour >= 5 && peakHour < 11) return "Early Bird Melophile";
    if (peakHour >= 11 && peakHour < 17) return "Daytime Flow State";
    return "Sunset & Chill Listener";
  }, [peakHour]);

  const maxHourVal = Math.max(1, ...data.hours);
  const totalUnique = Object.keys(data.tracks).length;

  return (
    <section className="dh-scroll flex-1 space-y-6 overflow-y-auto rounded-3xl border border-white/12 bg-black/20 p-6 backdrop-blur-2xl">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-[11px] font-medium tracking-widest text-white/50 uppercase">
            100% On-Device · Zero Tracking
          </p>
          <h2 className="text-xl font-bold tracking-tight">
            Instant Wrapped & Vibe Timeline
          </h2>
        </div>
        <button
          onClick={() => {
            if (!confirmReset) {
              setConfirmReset(true);
              return;
            }
            setConfirmReset(false);
            onReset();
          }}
          className={`flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium transition ${
            confirmReset
              ? "border-red-400/50 bg-red-500/25 text-red-100"
              : "border-white/15 bg-white/[0.08] text-white/80 hover:bg-white/20"
          }`}
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span>{confirmReset ? "Click Again to Wipe" : "Reset Stats"}</span>
        </button>
      </div>

      {/* Hero KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-3xl border border-white/12 bg-white/[0.06] p-5">
          <div className="flex items-center gap-2 text-xs text-white/60">
            <Clock className="h-4 w-4" />
            <span>Time Listened</span>
          </div>
          <p className="mt-2 text-3xl font-bold tracking-tight">
            {formatTotalTime(data.totalSeconds)}
          </p>
          <p className="mt-1 text-xs text-white/45">
            {totalUnique} unique tracks played
          </p>
        </div>

        <div className="rounded-3xl border border-white/12 bg-white/[0.06] p-5">
          <div className="flex items-center gap-2 text-xs text-white/60">
            <Flame className="h-4 w-4" />
            <span>Your Vibe</span>
          </div>
          <p className="mt-2 text-2xl font-bold tracking-tight">{vibeTag}</p>
          <p className="mt-1 text-xs text-white/45">
            {peakHour !== null
              ? `Peak hour: ${peakHour.toString().padStart(2, "0")}:00`
              : "Listen to unlock peak hour"}
          </p>
        </div>

        <div className="rounded-3xl border border-white/12 bg-white/[0.06] p-5">
          <div className="flex items-center gap-2 text-xs text-white/60">
            <BarChart3 className="h-4 w-4" />
            <span>#1 Artist</span>
          </div>
          <p className="mt-2 truncate text-2xl font-bold tracking-tight">
            {topArtists[0]?.artist || "—"}
          </p>
          <p className="mt-1 text-xs text-white/45">
            {topArtists[0]
              ? formatTotalTime(topArtists[0].seconds)
              : "Play some tracks"}
          </p>
        </div>
      </div>

      {/* 24-Hour Listening Heatmap */}
      <div className="rounded-3xl border border-white/12 bg-white/[0.05] p-5">
        <h3 className="mb-4 text-sm font-semibold text-white/90">
          24-Hour Listening Heatmap
        </h3>
        <div className="grid h-28 grid-cols-24 items-end gap-1.5">
          {data.hours.map((sec, hr) => {
            const pct = Math.max(8, Math.round((sec / maxHourVal) * 100));
            return (
              <div
                key={hr}
                title={`${hr}:00 — ${Math.round(sec / 60)} min`}
                className="flex h-full flex-col items-center justify-end gap-1"
              >
                <div
                  className="w-full rounded-t-md transition-all duration-500"
                  style={{
                    height: `${pct}%`,
                    background:
                      sec > 0
                        ? "rgba(255,255,255,0.85)"
                        : "rgba(255,255,255,0.12)",
                  }}
                />
              </div>
            );
          })}
        </div>
        <div className="mt-2 flex justify-between text-[10px] text-white/45">
          <span>12 AM</span>
          <span>6 AM</span>
          <span>12 PM</span>
          <span>6 PM</span>
          <span>11 PM</span>
        </div>
      </div>

      {/* Top Tracks & Top Artists */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-3xl border border-white/12 bg-white/[0.05] p-5">
          <h3 className="mb-3 text-sm font-semibold">Top Tracks</h3>
          {topTracks.length === 0 ? (
            <p className="py-10 text-center text-xs text-white/45">
              Abhi listening data collect ho raha hai — 2–3 gaane suno aur yahan magic dekho.
            </p>
          ) : (
            <div className="space-y-2">
              {topTracks.map((t, i) => (
                <div
                  key={t.key}
                  onClick={() => onReplayTrack(t)}
                  className="group flex cursor-pointer items-center gap-3 rounded-2xl bg-white/[0.04] p-2 transition hover:bg-white/12"
                >
                  <span className="w-5 text-center text-xs font-bold text-white/45">
                    {i + 1}
                  </span>
                  <div className="h-10 w-10 shrink-0 overflow-hidden rounded-xl bg-white/10">
                    <CoverImage
                      src={t.thumbnail}
                      ytId={t.key.startsWith("yt:") ? t.key.slice(3) : undefined}
                      iconClassName="h-4 w-4 text-white/50"
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold text-white">
                      {t.title}
                    </p>
                    <p className="truncate text-[11px] text-white/55">
                      {t.artist}
                    </p>
                  </div>
                  <span className="text-[11px] tabular-nums text-white/55">
                    {formatTotalTime(t.seconds)}
                  </span>
                  <Play className="h-3.5 w-3.5 text-white/60 opacity-0 transition group-hover:opacity-100" />
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-3xl border border-white/12 bg-white/[0.05] p-5">
          <h3 className="mb-3 text-sm font-semibold">Top Artists</h3>
          {topArtists.length === 0 ? (
            <p className="py-10 text-center text-xs text-white/45">
              No artist stats yet.
            </p>
          ) : (
            <div className="space-y-3">
              {topArtists.map((a, i) => {
                const maxArtistSec = Math.max(1, topArtists[0].seconds);
                const w = Math.max(12, Math.round((a.seconds / maxArtistSec) * 100));
                return (
                  <div key={a.artist} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="truncate font-medium text-white">
                        {i + 1}. {a.artist}
                      </span>
                      <span className="tabular-nums text-white/55">
                        {formatTotalTime(a.seconds)}
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
                      <div
                        className="h-full rounded-full bg-white/80 transition-all duration-500"
                        style={{ width: `${w}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
