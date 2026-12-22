import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Check, Download, Sparkles, X } from "lucide-react";
import { ExtractedPalette } from "../utils/colorExtractor";

interface PosterStudioModalProps {
  lines: string[];
  title: string;
  artist: string;
  artSrc?: string;
  palette: ExtractedPalette;
  onClose: () => void;
}

type PosterStyle = "glass" | "mesh" | "editorial";
type PosterRatio = "post" | "story";

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.split(/\s+/);
  const out: string[] = [];
  let current = "";

  for (const w of words) {
    const test = current ? `${current} ${w}` : w;
    if (ctx.measureText(test).width > maxWidth && current) {
      out.push(current);
      current = w;
    } else {
      current = test;
    }
  }
  if (current) out.push(current);
  return out;
}

export function PosterStudioModal({
  lines,
  title,
  artist,
  artSrc,
  palette,
  onClose,
}: PosterStudioModalProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [style, setStyle] = useState<PosterStyle>("glass");
  const [ratio, setRatio] = useState<PosterRatio>("post");
  const [customText, setCustomText] = useState(lines.join("\n"));
  const [saving, setSaving] = useState(false);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    let cancelled = false;

    async function renderPoster() {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const W = 1080;
      const H = ratio === "post" ? 1350 : 1920;
      canvas.width = W;
      canvas.height = H;

      const c0 = palette.colors[0] || [28, 37, 65];
      const c1 = palette.colors[1] || [68, 45, 95];
      const c2 = palette.colors[2] || [22, 92, 118];

      // 1. Background fill
      if (style === "editorial") {
        ctx.fillStyle = "#0b0c10";
        ctx.fillRect(0, 0, W, H);
        const glow = ctx.createRadialGradient(W * 0.8, H * 0.18, 40, W * 0.8, H * 0.18, W * 0.9);
        glow.addColorStop(0, `rgba(${c0[0]},${c0[1]},${c0[2]},0.55)`);
        glow.addColorStop(1, "rgba(11,12,16,0)");
        ctx.fillStyle = glow;
        ctx.fillRect(0, 0, W, H);
      } else {
        const bgGrad = ctx.createLinearGradient(0, 0, W, H);
        bgGrad.addColorStop(0, `rgb(${Math.round(c0[0] * 0.55)},${Math.round(c0[1] * 0.55)},${Math.round(c0[2] * 0.55)})`);
        bgGrad.addColorStop(1, `rgb(${Math.round(c1[0] * 0.35)},${Math.round(c1[1] * 0.35)},${Math.round(c1[2] * 0.35)})`);
        ctx.fillStyle = bgGrad;
        ctx.fillRect(0, 0, W, H);

        // Fluid mesh orbs
        const orbSpecs = [
          { x: W * 0.2, y: H * 0.22, r: W * 0.85, c: c0 },
          { x: W * 0.85, y: H * 0.35, r: W * 0.8, c: c1 },
          { x: W * 0.45, y: H * 0.85, r: W * 0.9, c: c2 },
        ];
        for (const o of orbSpecs) {
          const g = ctx.createRadialGradient(o.x, o.y, 0, o.x, o.y, o.r);
          g.addColorStop(0, `rgba(${o.c[0]},${o.c[1]},${o.c[2]},0.85)`);
          g.addColorStop(1, "rgba(0,0,0,0)");
          ctx.fillStyle = g;
          ctx.fillRect(0, 0, W, H);
        }

        // Subtle dark readability scrim
        ctx.fillStyle = style === "mesh" ? "rgba(6,8,14,0.22)" : "rgba(6,8,14,0.38)";
        ctx.fillRect(0, 0, W, H);
      }

      // 2. Glass card container for "glass" style
      const padX = 96;
      const cardTop = ratio === "post" ? 130 : 280;
      const cardBottom = H - (ratio === "post" ? 130 : 260);
      const cardH = cardBottom - cardTop;

      if (style === "glass") {
        ctx.save();
        drawRoundedRect(ctx, 64, cardTop - 40, W - 128, cardH + 80, 52);
        ctx.fillStyle = "rgba(255,255,255,0.08)";
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = "rgba(255,255,255,0.22)";
        ctx.stroke();
        ctx.restore();
      }

      // 3. Album Art + Track Header
      const artSize = 148;
      const headerY = cardTop + 26;

      if (artSrc) {
        let safeSrc = artSrc;
        if (
          (artSrc.startsWith("http://") || artSrc.startsWith("https://")) &&
          !artSrc.startsWith("http://127.0.0.1")
        ) {
          try {
            safeSrc = await invoke<string>("fetch_image_data_url", { url: artSrc });
          } catch {}
        }
        if (cancelled) return;
        const img = new Image();
        img.crossOrigin = "anonymous";
        await new Promise<void>((res) => {
          img.onload = () => res();
          img.onerror = () => res();
          img.src = safeSrc;
        });
        if (cancelled) return;

        if (img.naturalWidth > 0) {
          ctx.save();
          ctx.shadowColor = "rgba(0,0,0,0.45)";
          ctx.shadowBlur = 32;
          ctx.shadowOffsetY = 14;
          drawRoundedRect(ctx, padX, headerY, artSize, artSize, 28);
          ctx.clip();
          ctx.drawImage(img, padX, headerY, artSize, artSize);
          ctx.restore();
        }
      }

      const metaX = padX + artSize + 34;
      const metaMaxW = W - metaX - padX;
      ctx.fillStyle = "#ffffff";
      ctx.font = "700 40px -apple-system, BlinkMacSystemFont, 'SF Pro Display', sans-serif";
      const titleLines = wrapText(ctx, title, metaMaxW).slice(0, 2);
      titleLines.forEach((l, i) => {
        ctx.fillText(l, metaX, headerY + 58 + i * 48);
      });

      ctx.fillStyle = "rgba(255,255,255,0.68)";
      ctx.font = "500 30px -apple-system, BlinkMacSystemFont, 'SF Pro Display', sans-serif";
      ctx.fillText(
        artist.slice(0, 38),
        metaX,
        headerY + 66 + titleLines.length * 48
      );

      // 4. Giant Lyric Lines
      const rawLines = customText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(0, 5);

      const fontSize = rawLines.length <= 2 ? 74 : rawLines.length === 3 ? 62 : 52;
      const lineHeight = fontSize * 1.28;
      ctx.font = `800 ${fontSize}px -apple-system, BlinkMacSystemFont, 'SF Pro Display', sans-serif`;

      const wrappedBlocks: string[] = [];
      for (const l of rawLines) {
        wrappedBlocks.push(...wrapText(ctx, l, W - padX * 2));
      }

      const totalTextH = wrappedBlocks.length * lineHeight;
      const textAreaTop = headerY + artSize + 90;
      const textAreaBottom = cardBottom - 110;
      let startY =
        textAreaTop + Math.max(0, (textAreaBottom - textAreaTop - totalTextH) / 2) + fontSize;

      ctx.fillStyle = "#ffffff";
      ctx.shadowColor = "rgba(0,0,0,0.28)";
      ctx.shadowBlur = 24;

      for (const line of wrappedBlocks) {
        if (startY > textAreaBottom) break;
        ctx.fillText(line, padX, startY);
        startY += lineHeight;
      }

      ctx.shadowBlur = 0;

      // 5. Minimal Watermark Footer
      const footerY = cardBottom - 10;
      ctx.fillStyle = "rgba(255,255,255,0.5)";
      ctx.font = "600 24px -apple-system, BlinkMacSystemFont, sans-serif";
      ctx.fillText("WAV", padX, footerY);

      ctx.fillStyle = "rgba(255,255,255,0.32)";
      ctx.font = "500 22px -apple-system, BlinkMacSystemFont, sans-serif";
      const badge = "LYRIC POSTER STUDIO";
      const bw = ctx.measureText(badge).width;
      ctx.fillText(badge, W - padX - bw, footerY);
    }

    renderPoster();
    return () => {
      cancelled = true;
    };
  }, [style, ratio, customText, title, artist, artSrc, palette]);

  const handleSave = async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    setSaving(true);
    setSavedPath(null);
    setSaveError(null);
    try {
      const dataUrl = canvas.toDataURL("image/png");
      const filename = `wav_${title.slice(0, 24)}_${Date.now()}.png`;
      const path = await invoke<string>("save_poster_png", {
        filename,
        dataUrl,
      });
      setSavedPath(path);
    } catch (err) {
      setSaveError(`Save error: ${String(err)}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-6 backdrop-blur-2xl"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="grid max-h-[90vh] w-full max-w-4xl grid-cols-1 gap-6 overflow-hidden rounded-3xl border border-white/15 bg-[#0e1018]/90 p-6 shadow-2xl md:grid-cols-[1fr_320px]">
        {/* Live High-Res Preview */}
        <div className="flex items-center justify-center overflow-hidden rounded-2xl bg-black/40 p-4">
          <canvas
            ref={canvasRef}
            className="max-h-[72vh] w-auto max-w-full rounded-2xl shadow-2xl ring-1 ring-white/15"
          />
        </div>

        {/* Studio Controls */}
        <div className="flex flex-col justify-between gap-4">
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-white" />
                <h2 className="text-base font-bold">Lyric Poster Studio</h2>
              </div>
              <button
                onClick={onClose}
                className="rounded-full bg-white/10 p-1.5 text-white/70 hover:bg-white/20 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Style Presets */}
            <div>
              <label className="mb-1.5 block text-[11px] font-semibold tracking-wider text-white/55 uppercase">
                Style
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    ["glass", "Fluid Glass"],
                    ["mesh", "Vibrant Mesh"],
                    ["editorial", "Editorial"],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    onClick={() => setStyle(key)}
                    className={`rounded-xl border py-2 text-xs font-medium transition ${
                      style === key
                        ? "border-white bg-white text-black"
                        : "border-white/15 bg-white/[0.06] text-white/80 hover:bg-white/15"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Aspect Ratio */}
            <div>
              <label className="mb-1.5 block text-[11px] font-semibold tracking-wider text-white/55 uppercase">
                Format
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  onClick={() => setRatio("post")}
                  className={`rounded-xl border py-2 text-xs font-medium transition ${
                    ratio === "post"
                      ? "border-white bg-white text-black"
                      : "border-white/15 bg-white/[0.06] text-white/80 hover:bg-white/15"
                  }`}
                >
                  Post (4:5)
                </button>
                <button
                  onClick={() => setRatio("story")}
                  className={`rounded-xl border py-2 text-xs font-medium transition ${
                    ratio === "story"
                      ? "border-white bg-white text-black"
                      : "border-white/15 bg-white/[0.06] text-white/80 hover:bg-white/15"
                  }`}
                >
                  Story / Wallpaper (9:16)
                </button>
              </div>
            </div>

            {/* Editable Lyric Lines */}
            <div>
              <label className="mb-1.5 block text-[11px] font-semibold tracking-wider text-white/55 uppercase">
                Lyrics (Editable)
              </label>
              <textarea
                rows={4}
                value={customText}
                onChange={(e) => setCustomText(e.target.value)}
                className="w-full resize-none rounded-2xl border border-white/15 bg-white/[0.06] p-3 text-xs leading-relaxed text-white outline-none focus:border-white/35"
              />
            </div>
          </div>

          <div className="space-y-2.5">
            {savedPath && (
              <div className="flex items-start gap-2 rounded-xl border border-emerald-400/30 bg-emerald-500/15 p-2.5 text-[11px] text-emerald-200">
                <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span className="break-all">Saved: {savedPath}</span>
              </div>
            )}
            {saveError && (
              <div className="rounded-xl border border-red-400/30 bg-red-500/15 p-2.5 text-[11px] text-red-200">
                <span className="break-all">{saveError}</span>
              </div>
            )}

            <button
              onClick={handleSave}
              disabled={saving}
              className="flex w-full items-center justify-center gap-2 rounded-2xl bg-white py-3 text-sm font-semibold text-black shadow-lg transition hover:opacity-90 disabled:opacity-50"
            >
              <Download className="h-4 w-4" />
              <span>{saving ? "Exporting PNG..." : "Save High-Res PNG"}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
