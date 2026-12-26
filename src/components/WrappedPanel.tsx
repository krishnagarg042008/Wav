import { useEffect, useMemo, useState } from "react";
import {
  BarChart3,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  Flame,
  Play,
  RotateCcw,
} from "lucide-react";
import {
  computeListeningStreak,
  emptyBucket,
  getLocalDateKeys,
  TrackStat,
  WrappedData,
  WrappedPeriodBucket,
} from "../utils/statsStore";
import { CoverImage } from "./CoverImage";

type WrappedRange = "day" | "month" | "year" | "all";

interface WrappedPanelProps {
  data: WrappedData;
  onReset: () => void;
  onReplayTrack: (stat: TrackStat) => void;
}

const MONTH_SHORT = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

const MONTH_LONG = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

function formatTotalTime(sec: number): string {
  if (sec <= 0) return "0 min";
  if (sec < 60) return `${Math.round(sec)}s`;
  const mins = Math.floor(sec / 60);
  if (mins < 60) return `${mins} min`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return `${hrs}h ${rem}m`;
}

function formatDayLabel(dayKey: string, todayKey: string, yesterdayKey: string): string {
  const [yStr, mStr, dStr] = dayKey.split("-");
  const mIdx = Number(mStr) - 1;
  const dNum = Number(dStr);
  const base = `${dNum} ${MONTH_SHORT[mIdx] || mStr} ${yStr}`;
  if (dayKey === todayKey) return `Today · ${base}`;
  if (dayKey === yesterdayKey) return `Yesterday · ${base}`;
  return base;
}

function formatMonthLabel(monthKey: string): string {
  const [yStr, mStr] = monthKey.split("-");
  const mIdx = Number(mStr) - 1;
  return `${MONTH_LONG[mIdx] || mStr} ${yStr}`;
}

export function WrappedPanel({
  data,
  onReset,
  onReplayTrack,
}: WrappedPanelProps) {
  const nowKeys = useMemo(() => {
    const now = new Date();
    const yest = new Date(now);
    yest.setDate(now.getDate() - 1);
    return {
      ...getLocalDateKeys(now),
      yesterdayKey: getLocalDateKeys(yest).dayKey,
    };
  }, []);

  const [range, setRange] = useState<WrappedRange>("day");
  const [selectedDay, setSelectedDay] = useState<string>(nowKeys.dayKey);
  const [selectedMonth, setSelectedMonth] = useState<string>(nowKeys.monthKey);
  const [selectedYear, setSelectedYear] = useState<string>(nowKeys.yearKey);
  const [confirmReset, setConfirmReset] = useState(false);

  useEffect(() => {
    if (!confirmReset) return;
    const t = window.setTimeout(() => setConfirmReset(false), 3200);
    return () => window.clearTimeout(t);
  }, [confirmReset]);

  const availableDays = useMemo(() => {
    const set = new Set<string>([nowKeys.dayKey, ...Object.keys(data.daily)]);
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [data.daily, nowKeys.dayKey]);

  const availableMonths = useMemo(() => {
    const set = new Set<string>([nowKeys.monthKey, ...Object.keys(data.monthly)]);
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [data.monthly, nowKeys.monthKey]);

  const availableYears = useMemo(() => {
    const set = new Set<string>([nowKeys.yearKey, ...Object.keys(data.yearly)]);
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [data.yearly, nowKeys.yearKey]);

  const activeDayKey = availableDays.includes(selectedDay)
    ? selectedDay
    : availableDays[availableDays.length - 1];
  const activeMonthKey = availableMonths.includes(selectedMonth)
    ? selectedMonth
    : availableMonths[availableMonths.length - 1];
  const activeYearKey = availableYears.includes(selectedYear)
    ? selectedYear
    : availableYears[availableYears.length - 1];

  const activeBucket: WrappedPeriodBucket = useMemo(() => {
    if (range === "day") return data.daily[activeDayKey] || emptyBucket();
    if (range === "month") return data.monthly[activeMonthKey] || emptyBucket();
    if (range === "year") return data.yearly[activeYearKey] || emptyBucket();
    return data;
  }, [range, data, activeDayKey, activeMonthKey, activeYearKey]);

  const streak = useMemo(() => computeListeningStreak(data.daily), [data.daily]);

  const topTracks = useMemo(
    () =>
      Object.values(activeBucket.tracks)
        .sort((a, b) => b.seconds - a.seconds || b.plays - a.plays)
        .slice(0, 6),
    [activeBucket]
  );

  const topArtists = useMemo(() => {
    const map: Record<string, { artist: string; seconds: number; plays: number }> = {};
    for (const t of Object.values(activeBucket.tracks)) {
      const name = t.artist || "Unknown Artist";
      if (!map[name]) map[name] = { artist: name, seconds: 0, plays: 0 };
      map[name].seconds += t.seconds;
      map[name].plays += t.plays;
    }
    return Object.values(map)
      .sort((a, b) => b.seconds - a.seconds || b.plays - a.plays)
      .slice(0, 5);
  }, [activeBucket]);

  const peakHour = useMemo(() => {
    let maxIdx = 0;
    let maxVal = 0;
    activeBucket.hours.forEach((v, idx) => {
      if (v > maxVal) {
        maxVal = v;
        maxIdx = idx;
      }
    });
    return maxVal > 0 ? maxIdx : null;
  }, [activeBucket.hours]);

  const vibeTag = useMemo(() => {
    if (peakHour === null) return "Fresh Canvas";
    if (peakHour >= 0 && peakHour < 5) return "Nocturnal Audiophile";
    if (peakHour >= 5 && peakHour < 11) return "Early Bird Melophile";
    if (peakHour >= 11 && peakHour < 17) return "Daytime Flow State";
    return "Sunset & Chill Listener";
  }, [peakHour]);

  const totalUnique = Object.keys(activeBucket.tracks).length;
  const totalPlays = useMemo(
    () => Object.values(activeBucket.tracks).reduce((acc, t) => acc + t.plays, 0),
    [activeBucket]
  );

  // Period navigation helpers
  const navInfo = useMemo(() => {
    if (range === "day") {
      const idx = availableDays.indexOf(activeDayKey);
      return {
        label: formatDayLabel(activeDayKey, nowKeys.dayKey, nowKeys.yesterdayKey),
        canPrev: idx > 0,
        canNext: idx >= 0 && idx < availableDays.length - 1,
        prev: () => idx > 0 && setSelectedDay(availableDays[idx - 1]),
        next: () => idx < availableDays.length - 1 && setSelectedDay(availableDays[idx + 1]),
      };
    }
    if (range === "month") {
      const idx = availableMonths.indexOf(activeMonthKey);
      return {
        label: formatMonthLabel(activeMonthKey),
        canPrev: idx > 0,
        canNext: idx >= 0 && idx < availableMonths.length - 1,
        prev: () => idx > 0 && setSelectedMonth(availableMonths[idx - 1]),
        next: () => idx < availableMonths.length - 1 && setSelectedMonth(availableMonths[idx + 1]),
      };
    }
    if (range === "year") {
      const idx = availableYears.indexOf(activeYearKey);
      return {
        label: `${activeYearKey} Wrapped`,
        canPrev: idx > 0,
        canNext: idx >= 0 && idx < availableYears.length - 1,
        prev: () => idx > 0 && setSelectedYear(availableYears[idx - 1]),
        next: () => idx < availableYears.length - 1 && setSelectedYear(availableYears[idx + 1]),
      };
    }
    return {
      label: "All-Time Archive",
      canPrev: false,
      canNext: false,
      prev: () => {},
      next: () => {},
    };
  }, [
    range,
    availableDays,
    availableMonths,
    availableYears,
    activeDayKey,
    activeMonthKey,
    activeYearKey,
    nowKeys,
  ]);

  // Month daily bars (Day 1..N)
  const monthDailyBars = useMemo(() => {
    if (range !== "month") return [];
    const [yStr, mStr] = activeMonthKey.split("-");
    const y = Number(yStr);
    const m = Number(mStr);
    const daysInMonth = new Date(y, m, 0).getDate();
    const bars: { day: number; key: string; seconds: number }[] = [];
    for (let d = 1; d <= daysInMonth; d++) {
      const k = `${yStr}-${mStr}-${d < 10 ? "0" + d : d}`;
      bars.push({ day: d, key: k, seconds: data.daily[k]?.totalSeconds || 0 });
    }
    return bars;
  }, [range, activeMonthKey, data.daily]);

  // Year monthly bars (Jan..Dec)
  const yearMonthlyBars = useMemo(() => {
    if (range !== "year") return [];
    return MONTH_SHORT.map((label, idx) => {
      const m = idx + 1;
      const k = `${activeYearKey}-${m < 10 ? "0" + m : m}`;
      return { label, key: k, seconds: data.monthly[k]?.totalSeconds || 0 };
    });
  }, [range, activeYearKey, data.monthly]);

  const maxHourVal = Math.max(1, ...activeBucket.hours);
  const maxMonthDayVal = Math.max(1, ...monthDailyBars.map((b) => b.seconds));
  const maxYearMonthVal = Math.max(1, ...yearMonthlyBars.map((b) => b.seconds));

  const tabs: { id: WrappedRange; label: string }[] = [
    { id: "day", label: "Day" },
    { id: "month", label: "Month" },
    { id: "year", label: "Year" },
    { id: "all", label: "All Time" },
  ];

  return (
    <section className="dh-scroll flex-1 space-y-6 overflow-y-auto rounded-3xl border border-white/12 bg-black/30 p-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-[11px] font-medium tracking-widest text-white/50 uppercase">
            100% On-Device · Zero Tracking
          </p>
          <div className="mt-0.5 flex flex-wrap items-center gap-2.5">
            <h2 className="text-xl font-bold tracking-tight">
              Instant Wrapped & Vibe Timeline
            </h2>
            {streak.current > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/35 bg-amber-400/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-200">
                <Flame className="h-3 w-3" />
                {streak.current}d Streak
              </span>
            )}
          </div>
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

      {/* Period Switcher + Date Navigator */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.04] p-2">
        <div className="flex items-center gap-1 rounded-xl bg-black/30 p-1">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              onClick={() => setRange(tab.id)}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                range === tab.id
                  ? "bg-white text-black shadow-sm"
                  : "text-white/65 hover:text-white"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5 px-1">
          {range !== "all" && (
            <button
              onClick={navInfo.prev}
              disabled={!navInfo.canPrev}
              title="Previous period"
              className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/10 bg-white/[0.06] text-white/80 transition hover:bg-white/15 disabled:cursor-not-allowed disabled:opacity-30"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
          )}

          <div className="flex items-center gap-1.5 px-2 text-xs font-semibold text-white/90">
            <Calendar className="h-3.5 w-3.5 text-white/55" />
            <span>{navInfo.label}</span>
          </div>

          {range !== "all" && (
            <button
              onClick={navInfo.next}
              disabled={!navInfo.canNext}
              title="Next period"
              className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/10 bg-white/[0.06] text-white/80 transition hover:bg-white/15 disabled:cursor-not-allowed disabled:opacity-30"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Hero KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-3xl border border-white/12 bg-white/[0.06] p-5">
          <div className="flex items-center gap-2 text-xs text-white/60">
            <Clock className="h-4 w-4" />
            <span>Time Listened</span>
          </div>
          <p className="mt-2 text-3xl font-bold tracking-tight">
            {formatTotalTime(activeBucket.totalSeconds)}
          </p>
          <p className="mt-1 text-xs text-white/45">
            {totalUnique} unique tracks · {totalPlays} plays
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

      {/* Adaptive Activity Timeline */}
      {range === "month" ? (
        <div className="rounded-3xl border border-white/12 bg-white/[0.05] p-5">
          <div className="mb-4 flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-white/90">
              Daily Activity — {formatMonthLabel(activeMonthKey)}
            </h3>
            <span className="text-[11px] text-white/45">
              Click any active day to inspect
            </span>
          </div>
          <div
            className="grid h-28 items-end gap-1"
            style={{
              gridTemplateColumns: `repeat(${monthDailyBars.length}, minmax(0, 1fr))`,
            }}
          >
            {monthDailyBars.map((b) => {
              const pct = b.seconds > 0 ? Math.max(12, Math.round((b.seconds / maxMonthDayVal) * 100)) : 8;
              const isToday = b.key === nowKeys.dayKey;
              return (
                <button
                  key={b.key}
                  type="button"
                  onClick={() => {
                    if (b.seconds > 0 || isToday) {
                      setSelectedDay(b.key);
                      setRange("day");
                    }
                  }}
                  title={`Day ${b.day} — ${formatTotalTime(b.seconds)}`}
                  className="group flex h-full flex-col items-center justify-end gap-1"
                >
                  <div
                    className={`w-full rounded-t-md transition-all duration-300 ${
                      b.seconds > 0 ? "group-hover:bg-white" : ""
                    }`}
                    style={{
                      height: `${pct}%`,
                      background:
                        b.seconds > 0
                          ? isToday
                            ? "rgba(52,211,153,0.9)"
                            : "rgba(255,255,255,0.82)"
                          : "rgba(255,255,255,0.1)",
                    }}
                  />
                </button>
              );
            })}
          </div>
          <div className="mt-2 flex justify-between text-[10px] text-white/45">
            <span>1</span>
            <span>8</span>
            <span>15</span>
            <span>22</span>
            <span>{monthDailyBars.length}</span>
          </div>
        </div>
      ) : range === "year" ? (
        <div className="rounded-3xl border border-white/12 bg-white/[0.05] p-5">
          <div className="mb-4 flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-white/90">
              Monthly Breakdown — {activeYearKey}
            </h3>
            <span className="text-[11px] text-white/45">
              Click any active month to inspect
            </span>
          </div>
          <div className="grid h-28 grid-cols-12 items-end gap-2">
            {yearMonthlyBars.map((b) => {
              const pct = b.seconds > 0 ? Math.max(12, Math.round((b.seconds / maxYearMonthVal) * 100)) : 8;
              const isCurrent = b.key === nowKeys.monthKey;
              return (
                <button
                  key={b.key}
                  type="button"
                  onClick={() => {
                    if (b.seconds > 0 || isCurrent) {
                      setSelectedMonth(b.key);
                      setRange("month");
                    }
                  }}
                  title={`${b.label} ${activeYearKey} — ${formatTotalTime(b.seconds)}`}
                  className="group flex h-full flex-col items-center justify-end gap-1.5"
                >
                  <div
                    className="w-full rounded-t-lg transition-all duration-300"
                    style={{
                      height: `${pct}%`,
                      background:
                        b.seconds > 0
                          ? isCurrent
                            ? "rgba(52,211,153,0.9)"
                            : "rgba(255,255,255,0.85)"
                          : "rgba(255,255,255,0.1)",
                    }}
                  />
                  <span className="text-[10px] text-white/50 group-hover:text-white">
                    {b.label}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="rounded-3xl border border-white/12 bg-white/[0.05] p-5">
          <h3 className="mb-4 text-sm font-semibold text-white/90">
            24-Hour Listening Heatmap
          </h3>
          <div className="grid h-28 grid-cols-24 items-end gap-1.5">
            {activeBucket.hours.map((sec, hr) => {
              const pct = sec > 0 ? Math.max(12, Math.round((sec / maxHourVal) * 100)) : 8;
              return (
                <div
                  key={hr}
                  title={`${hr}:00 — ${formatTotalTime(sec)}`}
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
      )}

      {/* Top Tracks & Top Artists */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-3xl border border-white/12 bg-white/[0.05] p-5">
          <h3 className="mb-3 text-sm font-semibold">Top Tracks</h3>
          {topTracks.length === 0 ? (
            <p className="py-10 text-center text-xs text-white/45">
              {range === "all"
                ? "Abhi listening data collect ho raha hai — 2–3 gaane suno aur yahan magic dekho."
                : "Is period me abhi koi listening data record nahi hua — purana history All Time tab me safe hai."}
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
              No artist stats for this period yet.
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
