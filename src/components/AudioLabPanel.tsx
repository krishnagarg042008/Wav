import {
  CloudRain,
  Coffee,
  Disc,
  Headphones,
  RotateCcw,
  Sliders,
  Sparkles,
} from "lucide-react";
import {
  AmbientKey,
  EQ_BANDS,
  EQ_PRESETS,
  ReverbPreset,
} from "../utils/audioEngine";

interface AudioLabPanelProps {
  eqGains: number[];
  activePreset: string;
  reverb: ReverbPreset;
  ambient: Record<AmbientKey, number>;
  isLocalTrack: boolean;
  onSelectPreset: (presetKey: string) => void;
  onChangeBand: (index: number, db: number) => void;
  onChangeReverb: (preset: ReverbPreset) => void;
  onChangeAmbient: (key: AmbientKey, value: number) => void;
}

function formatFreq(hz: number): string {
  return hz >= 1000 ? `${hz / 1000}k` : `${hz}`;
}

export function AudioLabPanel({
  eqGains,
  activePreset,
  reverb,
  ambient,
  isLocalTrack,
  onSelectPreset,
  onChangeBand,
  onChangeReverb,
  onChangeAmbient,
}: AudioLabPanelProps) {
  const ambientMeta: {
    key: AmbientKey;
    label: string;
    desc: string;
    icon: typeof CloudRain;
  }[] = [
    {
      key: "rain",
      label: "Midnight Rain",
      desc: "Soft filtered rainfall behind any track",
      icon: CloudRain,
    },
    {
      key: "vinyl",
      label: "Vinyl Crackle",
      desc: "Warm analog record floor & dust pops",
      icon: Disc,
    },
    {
      key: "cafe",
      label: "Cafe Hum",
      desc: "Cozy low-frequency late-night room tone",
      icon: Coffee,
    },
  ];

  return (
    <section className="dh-scroll flex-1 space-y-6 overflow-y-auto rounded-3xl border border-white/12 bg-black/20 p-6 backdrop-blur-2xl">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-[11px] font-medium tracking-widest text-white/50 uppercase">
            Real-Time Web Audio DSP
          </p>
          <h2 className="text-xl font-bold tracking-tight">
            Audio Lab & Ambient Mixer
          </h2>
        </div>
        <button
          onClick={() => {
            onSelectPreset("flat");
            onChangeReverb("off");
            onChangeAmbient("rain", 0);
            onChangeAmbient("vinyl", 0);
            onChangeAmbient("cafe", 0);
          }}
          className="flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.08] px-3.5 py-1.5 text-xs font-medium text-white/85 transition hover:bg-white/20"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span>Reset All</span>
        </button>
      </div>

      {/* Section 1: Ambient Layer Mixer (Works on YT Music + Local!) */}
      <div className="rounded-3xl border border-white/12 bg-white/[0.05] p-5">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-white/85" />
            <h3 className="text-sm font-semibold">Ambient Layer Mixer</h3>
          </div>
          <span className="rounded-full border border-emerald-400/25 bg-emerald-400/15 px-2.5 py-0.5 text-[10px] font-semibold tracking-wider text-emerald-200 uppercase">
            Works on YT Music & Local
          </span>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {ambientMeta.map(({ key, label, desc, icon: Icon }) => {
            const val = ambient[key];
            const active = val > 0;
            return (
              <div
                key={key}
                className={`rounded-2xl border p-4 transition ${
                  active
                    ? "border-white/30 bg-white/14"
                    : "border-white/10 bg-black/20"
                }`}
              >
                <div className="mb-3 flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <div
                      className={`flex h-9 w-9 items-center justify-center rounded-xl ${
                        active
                          ? "bg-white text-black"
                          : "bg-white/10 text-white/80"
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                    </div>
                    <div>
                      <p className="text-sm font-semibold">{label}</p>
                      <p className="text-[11px] text-white/50">{desc}</p>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={Math.round(val * 100)}
                    onChange={(e) =>
                      onChangeAmbient(key, Number(e.target.value) / 100)
                    }
                    className="dh-slider flex-1"
                  />
                  <span className="w-9 text-right text-xs tabular-nums text-white/75">
                    {Math.round(val * 100)}%
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Section 2: 10-Band IEM / Headphone AutoEQ */}
      <div className="rounded-3xl border border-white/12 bg-white/[0.05] p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Headphones className="h-4 w-4 text-white/85" />
            <h3 className="text-sm font-semibold">
              10-Band IEM / Headphone AutoEQ
            </h3>
          </div>
          <span
            className={`rounded-full border px-2.5 py-0.5 text-[10px] font-semibold tracking-wider uppercase ${
              isLocalTrack
                ? "border-emerald-400/30 bg-emerald-400/15 text-emerald-200"
                : "border-amber-300/25 bg-amber-400/10 text-amber-200"
            }`}
          >
            {isLocalTrack
              ? "Active on Local & Offline Audio"
              : "Applies to Local & Offline Cached Tracks"}
          </span>
        </div>

        {/* Presets */}
        <div className="mb-5 flex flex-wrap gap-2">
          {Object.entries(EQ_PRESETS).map(([key, preset]) => (
            <button
              key={key}
              onClick={() => onSelectPreset(key)}
              className={`rounded-full border px-3.5 py-1.5 text-xs font-medium transition ${
                activePreset === key
                  ? "border-white bg-white text-black"
                  : "border-white/15 bg-white/[0.07] text-white/80 hover:bg-white/15"
              }`}
            >
              {preset.label}
            </button>
          ))}
        </div>

        {/* 10-Band Sliders */}
        <div className="grid grid-cols-5 gap-3 sm:grid-cols-10">
          {EQ_BANDS.map((freq, idx) => {
            const db = eqGains[idx] ?? 0;
            return (
              <div
                key={freq}
                className="flex flex-col items-center rounded-2xl border border-white/10 bg-black/20 px-2 py-3"
              >
                <span className="mb-2 text-[10px] font-semibold tabular-nums text-white/75">
                  {db > 0 ? `+${db.toFixed(1)}` : db.toFixed(1)}
                </span>

                <div className="flex h-28 items-center justify-center">
                  <input
                    type="range"
                    min={-10}
                    max={10}
                    step={0.5}
                    value={db}
                    onChange={(e) => onChangeBand(idx, Number(e.target.value))}
                    className="dh-slider w-24 -rotate-90"
                  />
                </div>

                <span className="mt-2 text-[10px] font-medium text-white/50">
                  {formatFreq(freq)}
                </span>
              </div>
            );
          })}
        </div>

        {/* Space Reverb */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-4">
          <div className="flex items-center gap-2 text-xs font-medium text-white/75">
            <Sliders className="h-3.5 w-3.5" />
            <span>Space Reverb Engine</span>
          </div>
          <div className="flex gap-1.5">
            {(["off", "room", "hall", "cathedral"] as ReverbPreset[]).map(
              (r) => (
                <button
                  key={r}
                  onClick={() => onChangeReverb(r)}
                  className={`rounded-full border px-3 py-1 text-xs font-medium capitalize transition ${
                    reverb === r
                      ? "border-white bg-white text-black"
                      : "border-white/15 bg-white/[0.06] text-white/75 hover:bg-white/15"
                  }`}
                >
                  {r}
                </button>
              )
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
