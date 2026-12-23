import { memo, useEffect, useRef } from "react";
import { ExtractedPalette, RGB } from "../utils/colorExtractor";

interface LiveBackdropProps {
  palette: ExtractedPalette;
  isPlaying: boolean;
  thumbnail?: string;
}

function boostColor([r, g, b]: RGB): RGB {
  const avg = (r + g + b) / 3;
  const sat = 1.5;
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return [
    clamp(avg + (r - avg) * sat),
    clamp(avg + (g - avg) * sat),
    clamp(avg + (b - avg) * sat),
  ];
}

export const LiveBackdrop = memo(function LiveBackdrop({
  palette,
  isPlaying,
}: LiveBackdropProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const targetColorsRef = useRef<RGB[]>(palette.colors.map(boostColor));
  const currentColorsRef = useRef<RGB[]>(palette.colors.map(boostColor));
  const isPlayingRef = useRef(isPlaying);
  const wakeRef = useRef<() => void>(() => {});

  useEffect(() => {
    targetColorsRef.current = palette.colors.map(boostColor);
    wakeRef.current();
  }, [palette]);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
    wakeRef.current();
  }, [isPlaying]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return;

    // Pure radial plasma mesh at 160x100 -> mathematically smooth, zero edges, zero CSS blur cost
    const W = 160;
    const H = 100;
    canvas.width = W;
    canvas.height = H;

    let frameId = 0;
    let lastDraw = 0;
    let running = false;
    let t = 0;

    const orbs = [
      { bx: 0.22, by: 0.25, rx: 0.34, ry: 0.28, sx: 0.85, sy: 0.62, r: 0.72, ps: 1.2 },
      { bx: 0.78, by: 0.24, rx: 0.32, ry: 0.3, sx: -0.74, sy: 0.78, r: 0.76, ps: 0.9 },
      { bx: 0.5, by: 0.78, rx: 0.36, ry: 0.26, sx: 0.68, sy: -0.72, r: 0.74, ps: 1.4 },
      { bx: 0.16, by: 0.76, rx: 0.28, ry: 0.3, sx: -0.82, sy: -0.58, r: 0.66, ps: 1.1 },
      { bx: 0.82, by: 0.74, rx: 0.28, ry: 0.28, sx: 0.72, sy: -0.86, r: 0.68, ps: 1.3 },
    ];

    const drawFrame = (): boolean => {
      const playing = isPlayingRef.current;
      t += playing ? 0.045 : 0.005;

      const cur = currentColorsRef.current;
      const tgt = targetColorsRef.current;
      let maxDiff = 0;
      const lerp = playing ? 0.065 : 0.14;

      for (let i = 0; i < 5; i++) {
        const target = tgt[i] || tgt[0];
        if (!cur[i]) cur[i] = [...target] as RGB;
        const dr = target[0] - cur[i][0];
        const dg = target[1] - cur[i][1];
        const db = target[2] - cur[i][2];
        maxDiff = Math.max(maxDiff, Math.abs(dr), Math.abs(dg), Math.abs(db));
        cur[i][0] += dr * lerp;
        cur[i][1] += dg * lerp;
        cur[i][2] += db * lerp;
      }

      const anchor = cur[4] || cur[0];
      ctx.globalCompositeOperation = "source-over";
      ctx.fillStyle = `rgb(${Math.round(anchor[0] * 0.22)}, ${Math.round(
        anchor[1] * 0.22
      )}, ${Math.round(anchor[2] * 0.22)})`;
      ctx.fillRect(0, 0, W, H);

      ctx.globalCompositeOperation = "screen";
      for (let i = 0; i < orbs.length; i++) {
        const o = orbs[i];
        const [r, g, b] = cur[i];
        const x = (o.bx + Math.sin(t * o.sx + i * 1.7) * o.rx) * W;
        const y = (o.by + Math.cos(t * o.sy + i * 2.2) * o.ry) * H;
        const breathe = 1 + Math.sin(t * o.ps + i) * 0.13;
        const radius = o.r * breathe * Math.max(W, H);

        const grad = ctx.createRadialGradient(x, y, 0, x, y, radius);
        grad.addColorStop(0, `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, 0.85)`);
        grad.addColorStop(0.48, `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, 0.34)`);
        grad.addColorStop(1, "rgba(0, 0, 0, 0)");

        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, W, H);
      }

      if (playing) {
        const ax = (0.5 + Math.sin(t * 0.52) * 0.4) * W;
        const ay = (0.45 + Math.cos(t * 0.38) * 0.34) * H;
        const [r0, g0, b0] = cur[1] || cur[0];
        const aura = ctx.createRadialGradient(ax, ay, 0, ax, ay, W * 0.55);
        aura.addColorStop(
          0,
          `rgba(${Math.min(255, Math.round(r0 + 45))}, ${Math.min(
            255,
            Math.round(g0 + 45)
          )}, ${Math.min(255, Math.round(b0 + 45))}, 0.34)`
        );
        aura.addColorStop(1, "rgba(0, 0, 0, 0)");
        ctx.fillStyle = aura;
        ctx.fillRect(0, 0, W, H);
      }

      return playing || maxDiff > 0.7;
    };

    const tick = (now: number) => {
      if (document.hidden) {
        running = false;
        return;
      }
      if (!lastDraw || now - lastDraw >= 32) {
        lastDraw = now;
        const keepGoing = drawFrame();
        if (!keepGoing) {
          running = false;
          return;
        }
      }
      frameId = requestAnimationFrame(tick);
    };

    const wake = () => {
      if (document.hidden || running) return;
      running = true;
      lastDraw = 0;
      frameId = requestAnimationFrame(tick);
    };
    wakeRef.current = wake;

    const onVis = () => {
      if (!document.hidden) wake();
    };
    document.addEventListener("visibilitychange", onVis);

    drawFrame();
    wake();

    return () => {
      running = false;
      cancelAnimationFrame(frameId);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  const scrimOpacity =
    palette.luminance > 185 ? 0.42 : palette.luminance > 140 ? 0.28 : 0.19;

  return (
    <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-[#06070b]">
      <canvas
        ref={canvasRef}
        className="absolute inset-0 h-full w-full opacity-95"
      />
      <div
        className="absolute inset-0 transition-colors duration-700"
        style={{
          background: `radial-gradient(circle at 42% 32%, rgba(6,8,14,${
            scrimOpacity * 0.42
          }), rgba(6,8,14,${scrimOpacity + 0.28}))`,
        }}
      />
    </div>
  );
});
