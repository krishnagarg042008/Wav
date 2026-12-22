import { useEffect, useRef } from "react";
import { audioEngine } from "../utils/audioEngine";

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
  secondary = [255, 255, 255],
  height = 56,
  bars = 36,
  className = "",
}: AudioVisualizerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const smoothedRef = useRef<number[]>(new Array(bars).fill(0.08));

  useEffect(() => {
    let raf = 0;
    let phase = 0;

    const render = () => {
      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext("2d");
        if (ctx) {
          const dpr = Math.min(window.devicePixelRatio || 1, 2);
          const w = canvas.clientWidth || 300;
          const h = height;
          if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
            canvas.width = w * dpr;
            canvas.height = h * dpr;
          }
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.clearRect(0, 0, w, h);

          const fft = audioEngine.getFrequencyData();
          let hasLiveSignal = false;
          if (fft && isPlaying) {
            let sum = 0;
            for (let i = 0; i < Math.min(24, fft.length); i++) sum += fft[i];
            hasLiveSignal = sum > 25;
          }

          phase += isPlaying ? 0.085 : 0.015;
          const gap = 3;
          const barW = Math.max(2, (w - gap * (bars - 1)) / bars);

          const grad = ctx.createLinearGradient(0, h, 0, 0);
          grad.addColorStop(0, `rgba(${accent[0]}, ${accent[1]}, ${accent[2]}, 0.55)`);
          grad.addColorStop(0.6, `rgba(${accent[0]}, ${accent[1]}, ${accent[2]}, 0.92)`);
          grad.addColorStop(1, `rgba(${secondary[0]}, ${secondary[1]}, ${secondary[2]}, 0.95)`);
          ctx.fillStyle = grad;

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

            const prev = smoothedRef.current[i] ?? 0.08;
            const next = prev + (target - prev) * (target > prev ? 0.35 : 0.16);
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
      raf = requestAnimationFrame(render);
    };

    raf = requestAnimationFrame(render);
    return () => cancelAnimationFrame(raf);
  }, [isPlaying, accent, secondary, height, bars]);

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
  isPlaying: boolean;
  size?: number;
  accent?: [number, number, number];
}

export function VinylDisc({
  coverUrl,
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
        className="absolute rounded-full blur-3xl transition-opacity duration-700 pointer-events-none"
        style={{
          width: size * 0.86,
          height: size * 0.86,
          opacity: isPlaying ? 0.38 : 0.14,
          background: `radial-gradient(circle, rgba(${accent[0]},${accent[1]},${accent[2]},0.9), transparent 70%)`,
        }}
      />

      <div
        className="relative rounded-full shadow-[0_24px_65px_rgba(0,0,0,0.75)] flex items-center justify-center"
        style={{
          width: size,
          height: size,
          background:
            "repeating-radial-gradient(circle at center, #0e0e11 0px, #0e0e11 2px, #17171c 3px, #0b0b0e 4px)",
          border: "1px solid rgba(255,255,255,0.12)",
          animation: "wav-vinyl-spin 11s linear infinite",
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
          {coverUrl ? (
            <img
              src={coverUrl}
              alt="Vinyl Label"
              className="w-full h-full object-cover"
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

      <style>{`
        @keyframes wav-vinyl-spin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
      `}</style>
    </div>
  );
}
