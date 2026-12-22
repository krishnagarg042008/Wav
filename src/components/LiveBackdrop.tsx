import { memo, useEffect, useRef } from "react";
import { ExtractedPalette, RGB } from "../utils/colorExtractor";

interface LiveBackdropProps {
  palette: ExtractedPalette;
  isPlaying: boolean;
  thumbnail?: string;
}

export const LiveBackdrop = memo(function LiveBackdrop({
  palette,
  isPlaying,
  thumbnail,
}: LiveBackdropProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const targetColorsRef = useRef<RGB[]>(palette.colors);
  const currentColorsRef = useRef<RGB[]>(
    palette.colors.map((c) => [...c] as RGB)
  );
  const isPlayingRef = useRef(isPlaying);
  const wakeRef = useRef<() => void>(() => {});

  useEffect(() => {
    targetColorsRef.current = palette.colors;
    wakeRef.current();
  }, [palette]);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
    wakeRef.current();
  }, [isPlaying]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const W = 180;
    const H = 112;
    canvas.width = W;
    canvas.height = H;

    let frameId = 0;
    let lastDraw = 0;
    let running = false;
    let t = 0;

    const orbs = [
      { bx: 0.22, by: 0.25, rx: 0.34, ry: 0.28, sx: 0.85, sy: 0.62, r: 0.62, ps: 1.2 },
      { bx: 0.78, by: 0.24, rx: 0.32, ry: 0.3, sx: -0.74, sy: 0.78, r: 0.66, ps: 0.9 },
      { bx: 0.5, by: 0.78, rx: 0.36, ry: 0.26, sx: 0.68, sy: -0.72, r: 0.64, ps: 1.4 },
      { bx: 0.16, by: 0.76, rx: 0.28, ry: 0.3, sx: -0.82, sy: -0.58, r: 0.56, ps: 1.1 },
      { bx: 0.82, by: 0.74, rx: 0.28, ry: 0.28, sx: 0.72, sy: -0.86, r: 0.58, ps: 1.3 },
    ];

    const drawFrame = (): boolean => {
      const playing = isPlayingRef.current;
      t += playing ? 0.085 : 0.008;

      const cur = currentColorsRef.current;
      const tgt = targetColorsRef.current;
      let maxDiff = 0;
      const lerp = playing ? 0.1 : 0.18;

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
      ctx.fillStyle = `rgb(${Math.round(anchor[0] * 0.24)}, ${Math.round(
        anchor[1] * 0.24
      )}, ${Math.round(anchor[2] * 0.24)})`;
      ctx.fillRect(0, 0, W, H);

      ctx.globalCompositeOperation = "screen";
      for (let i = 0; i < orbs.length; i++) {
        const o = orbs[i];
        const [r, g, b] = cur[i];
        const x = (o.bx + Math.sin(t * o.sx + i * 1.7) * o.rx) * W;
        const y = (o.by + Math.cos(t * o.sy + i * 2.2) * o.ry) * H;
        const breathe = 1 + Math.sin(t * o.ps + i) * 0.14;
        const radius = o.r * breathe * Math.max(W, H);

        const grad = ctx.createRadialGradient(x, y, 0, x, y, radius);
        grad.addColorStop(0, `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, 0.85)`);
        grad.addColorStop(0.45, `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, 0.36)`);
        grad.addColorStop(1, "rgba(0, 0, 0, 0)");

        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, W, H);
      }

      if (playing) {
        const ax = (0.5 + Math.sin(t * 0.55) * 0.42) * W;
        const ay = (0.45 + Math.cos(t * 0.42) * 0.35) * H;
        const [r0, g0, b0] = cur[1] || cur[0];
        const aura = ctx.createRadialGradient(ax, ay, 0, ax, ay, W * 0.45);
        aura.addColorStop(
          0,
          `rgba(${Math.min(255, Math.round(r0 + 50))}, ${Math.min(
            255,
            Math.round(g0 + 50)
          )}, ${Math.min(255, Math.round(b0 + 50))}, 0.38)`
        );
        aura.addColorStop(1, "rgba(0, 0, 0, 0)");
        ctx.fillStyle = aura;
        ctx.fillRect(0, 0, W, H);
      }

      return playing || maxDiff > 0.8;
    };

    const tick = (now: number) => {
      if (document.hidden) {
        running = false;
        return;
      }
      if (now - lastDraw >= 48) {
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
    palette.luminance > 185 ? 0.42 : palette.luminance > 140 ? 0.28 : 0.18;

  return (
    <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-[#06070b]">
      <canvas
        ref={canvasRef}
        className="absolute inset-0 h-full w-full scale-110 opacity-95 blur-[32px] saturate-[1.85] contrast-115"
      />

      {thumbnail && (
        <>
          <img
            src={thumbnail}
            alt=""
            className="dh-art-swirl-a absolute -inset-12 h-[calc(100%+6rem)] w-[calc(100%+6rem)] object-cover opacity-50 mix-blend-screen blur-[64px] saturate-[1.7]"
            style={{ animationPlayState: isPlaying ? "running" : "paused" }}
          />
          <img
            src={thumbnail}
            alt=""
            className="dh-art-swirl-b absolute -inset-12 h-[calc(100%+6rem)] w-[calc(100%+6rem)] object-cover opacity-35 mix-blend-soft-light blur-[48px] saturate-200"
            style={{ animationPlayState: isPlaying ? "running" : "paused" }}
          />
        </>
      )}

      <div
        className="absolute inset-0 transition-colors duration-700"
        style={{
          background: `radial-gradient(circle at 42% 32%, rgba(6,8,14,${
            scrimOpacity * 0.4
          }), rgba(6,8,14,${scrimOpacity + 0.26}))`,
        }}
      />
    </div>
  );
});
