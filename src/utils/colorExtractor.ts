export type RGB = [number, number, number];

export interface ExtractedPalette {
  colors: RGB[];
  luminance: number;
}

export const DEFAULT_PALETTE: ExtractedPalette = {
  colors: [
    [28, 42, 82],
    [18, 98, 128],
    [92, 42, 118],
    [20, 32, 54],
    [140, 62, 92],
  ],
  luminance: 45,
};

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r:
        h = (g - b) / d + (g < b ? 6 : 0);
        break;
      case g:
        h = (b - r) / d + 2;
        break;
      case b:
        h = (r - g) / d + 4;
        break;
    }
    h *= 60;
  }
  return [h, s, l];
}

function boostVibrancy([r, g, b]: RGB): RGB {
  const avg = (r + g + b) / 3;
  const sat = 1.35;
  const clamp = (n: number) => Math.max(14, Math.min(238, Math.round(n)));
  return [
    clamp(avg + (r - avg) * sat),
    clamp(avg + (g - avg) * sat),
    clamp(avg + (b - avg) * sat),
  ];
}

function colorDistance(a: RGB, b: RGB): number {
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

export async function extractPaletteFromImage(
  imageSrc: string
): Promise<ExtractedPalette> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";

    img.onload = () => {
      try {
        const size = 48;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) return resolve(DEFAULT_PALETTE);

        ctx.drawImage(img, 0, 0, size, size);
        const { data } = ctx.getImageData(0, 0, size, size);

        // Group pixels into 12 hue buckets (30 deg each) so secondary colors (e.g. teal + orange) survive
        const buckets: { r: number; g: number; b: number; weight: number }[] =
          Array.from({ length: 12 }, () => ({ r: 0, g: 0, b: 0, weight: 0 }));

        let lumSum = 0;
        let pixelCount = 0;
        let darkTone: RGB = [16, 20, 32];
        let darkBestScore = -1;

        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const a = data[i + 3];
          if (a < 180) continue;

          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          lumSum += lum;
          pixelCount++;

          const [h, s, l] = rgbToHsl(r, g, b);

          // Track a rich dark anchor tone for depth
          if (l > 0.08 && l < 0.28) {
            const dScore = s * 1.4 + (0.28 - l);
            if (dScore > darkBestScore) {
              darkBestScore = dScore;
              darkTone = [r, g, b];
            }
          }

          if (s < 0.14 || l < 0.12 || l > 0.88) continue;

          const idx = Math.floor(h / 30) % 12;
          const weight = s * s * (1 - Math.abs(l - 0.5) * 1.4) + 0.05;
          buckets[idx].r += r * weight;
          buckets[idx].g += g * weight;
          buckets[idx].b += b * weight;
          buckets[idx].weight += weight;
        }

        const ranked = buckets
          .filter((b) => b.weight > 0.6)
          .sort((a, b) => b.weight - a.weight)
          .map(
            (b): RGB =>
              boostVibrancy([
                b.r / b.weight,
                b.g / b.weight,
                b.b / b.weight,
              ])
          );

        const picked: RGB[] = [];
        for (const rgb of ranked) {
          if (picked.length >= 4) break;
          if (picked.every((p) => colorDistance(p, rgb) > 52)) {
            picked.push(rgb);
          }
        }

        // Always include the deep anchor tone for Apple Music-like contrast depth
        picked.push(darkTone);

        while (picked.length < 5) {
          const base = picked[0] || [45, 65, 110];
          picked.push([
            Math.max(12, Math.round(base[0] * 0.55)),
            Math.max(12, Math.round(base[1] * 0.55)),
            Math.max(18, Math.round(base[2] * 0.7)),
          ]);
        }

        resolve({
          colors: picked.slice(0, 5),
          luminance: pixelCount > 0 ? lumSum / pixelCount : 60,
        });
      } catch {
        resolve(DEFAULT_PALETTE);
      }
    };

    img.onerror = () => resolve(DEFAULT_PALETTE);
    img.src = imageSrc;
  });
}
