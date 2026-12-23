import { useEffect, useRef } from "react";
import { audioEngine } from "../utils/audioEngine";
import { CoverImage } from "./CoverImage";

const DEFAULT_SECONDARY: [number, number, number] = [255, 255, 255];

interface AudioVisualizerProps {
  isPlaying: boolean;
  accent: [number, number, number];
  secondary?: [number, number, number];
  height?: number;
  bars?: number;
  className?: string;
}

export function AudioVisualizer({
  isPlaying,
  accent,
  secondary = DEFAULT_SECONDARY,
  height = 56,
  bars = 36,
  className = "",
}: AudioVisualizerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const smoothedRef = useRef<number[]>(new Array(bars).fill(0.06));
  const phaseRef = useRef<number>(0);

  const [ar, ag, ab] = accent;
  const [sr, sg, sb] = secondary;

  useEffect(() => {
    if (smoothedRef.current.length !== bars) {
      smoothedRef.current = new Array(bars).fill(0.06);
    }

    let raf = 0;
    let active = true;
    const canvasEl = canvasRef.current;
    let cachedWidth = canvasEl?.clientWidth || 0;
    const ro =
      canvasEl && typeof ResizeObserver !== "undefined"
        ? new ResizeObserver((entries) => {
            const w = entries[0]?.contentRect.width ?? canvasEl.clientWidth;
            cachedWidth = w;
          })
        : null;
    if (ro && canvasEl) ro.observe(canvasEl);

    let cachedGrad: CanvasGradient | null = null;
    let cachedCtx: CanvasRenderingContext2D | null = null;

    let lastDraw = 0;

    const render = (now: number) => {
      if (!active || document.hidden) return;
      if (lastDraw && now - lastDraw < 28) {
        raf = requestAnimationFrame(render);
        return;
      }
      lastDraw = now;
      const canvas = canvasRef.current;
      let maxDelta = 0;

      const w = cachedWidth || canvas?.clientWidth || 0;
      if (canvas && w > 0) {
        cachedWidth = w;
        const ctx = canvas.getContext("2d");
        if (ctx) {
          const dpr = 1;
          const h = height;
          const pw = Math.round(w * dpr);
          const ph = Math.round(h * dpr);
          if (canvas.width !== pw || canvas.height !== ph) {
            canvas.width = pw;
            canvas.height = ph;
          }
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.clearRect(0, 0, w, h);

          const fft = isPlaying ? audioEngine.getFrequencyData() : null;
          let hasLiveSignal = false;
          if (fft && isPlaying) {
            let sum = 0;
            for (let i = 0; i < Math.min(24, fft.length); i++) sum += fft[i];
            hasLiveSignal = sum > 25;
          }

          if (isPlaying) phaseRef.current += 0.085;
          const phase = phaseRef.current;
          const gap = 3;
          const barW = Math.max(2, (w - gap * (bars - 1)) / bars);

          if (!cachedGrad || cachedCtx !== ctx) {
            const grad = ctx.createLinearGradient(0, h, 0, 0);
            grad.addColorStop(0, `rgba(${ar}, ${ag}, ${ab}, 0.55)`);
            grad.addColorStop(0.6, `rgba(${ar}, ${ag}, ${ab}, 0.92)`);
            grad.addColorStop(1, `rgba(${sr}, ${sg}, ${sb}, 0.95)`);
            cachedGrad = grad;
            cachedCtx = ctx;
          }
          ctx.fillStyle = cachedGrad;

          for (let i = 0; i < bars; i++) {
            let target = 0.06;
            if (hasLiveSignal && fft) {
              const binIdx = Math.min(fft.length - 1, Math.floor((i / bars) * (fft.length * 0.72)));
              target = Math.max(0.07, fft[binIdx] / 255);
            } else if (isPlaying) {
              const centerDist = Math.abs(i - bars / 2) / (bars / 2);
              const env = 1 - centerDist * 0.55;
              const wave1 = Math.sin(phase * 1.4 + i * 0.42) * 0.34;
              const wave2 = Math.cos(phase * 2.3 - i * 0.27) * 0.24;
              const pulse = Math.pow(Math.abs(Math.sin(phase * 0.85)), 3) * 0.28;
              target = Math.max(0.08, Math.min(0.95, (0.36 + wave1 + wave2 + pulse) * env));
            }

            const prev = smoothedRef.current[i] ?? 0.06;
            const next = prev + (target - prev) * (target > prev ? 0.35 : 0.16);
            maxDelta = Math.max(maxDelta, Math.abs(next - target));
            smoothedRef.current[i] = next;

            const barH = Math.max(3, next * (h - 4));
            const x = i * (barW + gap);
            const y = h - barH;
            const r = Math.min(barW / 2, 3);

            ctx.beginPath();
            ctx.roundRect(x, y, barW, barH, r);
            ctx.fill();
          }
        }
      }

      if (isPlaying || maxDelta > 0.004) {
        raf = requestAnimationFrame(render);
      }
    };

    const onVis = () => {
      if (!document.hidden && active) {
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(render);
      }
    };
    document.addEventListener("visibilitychange", onVis);
    raf = requestAnimationFrame(render);

    return () => {
      active = false;
      cancelAnimationFrame(raf);
      ro?.disconnect();
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [isPlaying, ar, ag, ab, sr, sg, sb, height, bars]);

  return (
    <canvas
      ref={canvasRef}
      style={{ height: `${height}px` }}
      className={`w-full block ${className}`}
    />
  );
}

interface VinylDiscProps {
  coverUrl?: string;
  ytId?: string;
  isPlaying: boolean;
  size?: number;
  accent?: [number, number, number];
}

export function VinylDisc({
  coverUrl,
  ytId,
  isPlaying,
  size = 290,
  accent = [120, 180, 255],
}: VinylDiscProps) {
  return (
    <div
      className="relative flex items-center justify-center select-none"
      style={{ width: size + 26, height: size }}
    >
      <div
        className="absolute rounded-full transition-opacity duration-700 pointer-events-none"
        style={{
          width: size * 0.86,
          height: size * 0.86,
          opacity: isPlaying ? 0.38 : 0.14,
          background: `radial-gradient(circle, rgba(${accent[0]},${accent[1]},${accent[2]},0.9), transparent 70%)`,
        }}
      />

      <div
        className="wav-vinyl-disc relative rounded-full shadow-[0_24px_65px_rgba(0,0,0,0.75)] flex items-center justify-center"
        style={{
          width: size,
          height: size,
          background:
            "repeating-radial-gradient(circle at center, #0e0e11 0px, #0e0e11 2px, #17171c 3px, #0b0b0e 4px)",
          border: "1px solid rgba(255,255,255,0.12)",
          animationPlayState: isPlaying ? "running" : "paused",
        }}
      >
        <div
          className="absolute inset-0 rounded-full pointer-events-none"
          style={{
            background:
              "conic-gradient(from 40deg, transparent 0deg, rgba(255,255,255,0.09) 35deg, transparent 70deg, transparent 180deg, rgba(255,255,255,0.07) 215deg, transparent 255deg)",
          }}
        />

        <div
          className="relative rounded-full overflow-hidden border-2 border-white/15 shadow-inner flex items-center justify-center bg-zinc-900"
          style={{ width: size * 0.42, height: size * 0.42 }}
        >
          {coverUrl || ytId ? (
            <CoverImage
              src={coverUrl}
              ytId={ytId}
              alt="Vinyl Label"
              className="w-full h-full object-cover"
              iconClassName="h-8 w-8 text-white/35"
            />
          ) : (
            <div className="w-full h-full bg-gradient-to-br from-white/20 to-black" />
          )}
          <div className="absolute w-3.5 h-3.5 rounded-full bg-[#09090b] border border-white/25 shadow-inner" />
        </div>
      </div>

      <div
        className="absolute top-3 right-1 origin-top-right transition-transform duration-700 ease-out pointer-events-none"
        style={{
          transform: isPlaying ? "rotate(18deg)" : "rotate(-6deg)",
        }}
      >
        <div className="w-7 h-7 rounded-full bg-zinc-800 border border-white/25 shadow-lg flex items-center justify-center ml-auto">
          <div className="w-2.5 h-2.5 rounded-full bg-zinc-400" />
        </div>
        <div className="w-1 h-28 bg-gradient-to-b from-zinc-300 via-zinc-400 to-zinc-600 rounded-full mx-auto -mt-2 shadow-md" />
        <div className="w-3.5 h-6 bg-zinc-200 rounded-sm mx-auto -mt-1 rotate-12 shadow-lg border border-black/30" />
      </div>
    </div>
  );
}
