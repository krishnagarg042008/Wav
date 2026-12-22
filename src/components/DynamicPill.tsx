import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  Disc3,
  Maximize2,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  X,
} from "lucide-react";

interface PillState {
  title: string;
  artist: string;
  thumbnail?: string | null;
  lyric_line: string;
  is_playing: boolean;
  progress: number;
  accent: [number, number, number];
}

const EMPTY_STATE: PillState = {
  title: "Wav Ready",
  artist: "Play any track",
  thumbnail: null,
  lyric_line: "",
  is_playing: false,
  progress: 0,
  accent: [56, 130, 210],
};

export function DynamicPill() {
  const [state, setState] = useState<PillState>(EMPTY_STATE);
  const [expanded, setExpanded] = useState(false);
  const [imgError, setImgError] = useState(false);
  const collapseTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setImgError(false);
  }, [state.thumbnail]);

  useEffect(() => {
    invoke<PillState | null>("get_pill_state")
      .then((initial) => {
        if (initial) setState(initial);
      })
      .catch(() => {});

    const unlistenPromise = listen<PillState>("dhwave-state", (event) => {
      if (event.payload) setState(event.payload);
    });

    return () => {
      if (collapseTimerRef.current) window.clearTimeout(collapseTimerRef.current);
      unlistenPromise.then((fn) => fn()).catch(() => {});
    };
  }, []);

  const handleEnter = () => {
    if (collapseTimerRef.current) {
      window.clearTimeout(collapseTimerRef.current);
      collapseTimerRef.current = null;
    }
    if (!expanded) {
      setExpanded(true);
      invoke("resize_pill_window", { expanded: true }).catch(() => {});
    }
  };

  const handleLeave = () => {
    collapseTimerRef.current = window.setTimeout(() => {
      setExpanded(false);
      invoke("resize_pill_window", { expanded: false }).catch(() => {});
    }, 260);
  };

  const sendControl = (action: string) => {
    invoke("pill_control", { action }).catch(() => {});
  };

  const [r, g, b] = state.accent || [56, 130, 210];
  const showArt = Boolean(state.thumbnail && !imgError);

  return (
    <div
      onMouseEnter={handleEnter}
      onMouseLeave={handleLeave}
      className="flex h-screen w-screen items-start justify-center bg-transparent p-1"
    >
      <div
        className={`relative flex w-full overflow-hidden border border-white/18 text-white shadow-[0_14px_40px_rgba(0,0,0,0.65)] backdrop-blur-2xl transition-all duration-300 ${
          expanded
            ? "h-[116px] flex-col justify-between rounded-[28px] px-4 py-3"
            : "h-[40px] items-center justify-between rounded-full px-2.5"
        }`}
        style={{
          background: `radial-gradient(circle at 18% 50%, rgba(${r},${g},${b},0.46), rgba(10,11,16,0.92) 72%)`,
        }}
      >
        {!expanded ? (
          <div className="flex w-full items-center gap-2.5">
            <button
              onClick={() => sendControl("focus")}
              className="h-6 w-6 shrink-0 overflow-hidden rounded-full bg-white/15 ring-1 ring-white/25"
            >
              {showArt ? (
                <img
                  src={state.thumbnail!}
                  alt=""
                  referrerPolicy="no-referrer"
                  onError={() => setImgError(true)}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center">
                  <Disc3 className="h-3.5 w-3.5 text-white/60" />
                </div>
              )}
            </button>

            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold leading-tight text-white">
                {state.title}
              </p>
            </div>

            <div className="flex h-4 items-end gap-[2.5px] pr-1">
              {[0, 0.2, 0.4, 0.15].map((delay, i) => (
                <span
                  key={i}
                  className={`w-[2.5px] rounded-full ${
                    state.is_playing ? "dh-wave-bar h-3.5" : "h-1.5 opacity-45"
                  }`}
                  style={{
                    backgroundColor: `rgb(${Math.min(255, r + 90)}, ${Math.min(
                      255,
                      g + 90
                    )}, ${Math.min(255, b + 90)})`,
                    animationDelay: `${delay}s`,
                  }}
                />
              ))}
            </div>
          </div>
        ) : (
          <>
            <div className="flex items-center gap-3">
              <button
                onClick={() => sendControl("focus")}
                title="Open Wav"
                className="h-14 w-14 shrink-0 overflow-hidden rounded-2xl bg-white/15 shadow-lg ring-1 ring-white/25 transition hover:scale-105"
              >
                {showArt ? (
                  <img
                    src={state.thumbnail!}
                    alt=""
                    referrerPolicy="no-referrer"
                    onError={() => setImgError(true)}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center">
                    <Disc3 className="h-6 w-6 text-white/50" />
                  </div>
                )}
              </button>

              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold leading-tight text-white">
                  {state.title}
                </p>
                <p className="truncate text-[11px] text-white/60">
                  {state.artist}
                </p>
                {state.lyric_line && (
                  <p className="mt-1 truncate text-[11px] font-medium text-white/90">
                    ♪ {state.lyric_line}
                  </p>
                )}
              </div>

              <div className="flex flex-col items-end gap-1 self-start">
                <button
                  onClick={() => invoke("hide_pill_window").catch(() => {})}
                  title="Hide Pill"
                  className="rounded-full p-1 text-white/45 transition hover:bg-white/15 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
                <button
                  onClick={() => sendControl("focus")}
                  title="Open Main Window"
                  className="rounded-full p-1 text-white/55 transition hover:bg-white/15 hover:text-white"
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <div className="h-1 flex-1 overflow-hidden rounded-full bg-white/18">
                <div
                  className="h-full rounded-full bg-white transition-all duration-200"
                  style={{
                    width: `${Math.max(0, Math.min(100, state.progress * 100))}%`,
                  }}
                />
              </div>

              <div className="flex items-center gap-3">
                <button
                  onClick={() => sendControl("prev")}
                  className="text-white/75 transition hover:scale-110 hover:text-white"
                >
                  <SkipBack className="h-4 w-4 fill-current" />
                </button>
                <button
                  onClick={() => sendControl("toggle")}
                  className="flex h-7 w-7 items-center justify-center rounded-full bg-white text-black shadow transition hover:scale-105"
                >
                  {state.is_playing ? (
                    <Pause className="h-3.5 w-3.5 fill-current" />
                  ) : (
                    <Play className="ml-0.5 h-3.5 w-3.5 fill-current" />
                  )}
                </button>
                <button
                  onClick={() => sendControl("next")}
                  className="text-white/75 transition hover:scale-110 hover:text-white"
                >
                  <SkipForward className="h-4 w-4 fill-current" />
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
