import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Disc3 } from "lucide-react";

const resolvedCache = new Map<string, string>();
const inflight = new Map<string, Promise<string>>();

function fetchViaRustCached(url: string): Promise<string> {
  const cached = resolvedCache.get(url);
  if (cached) return Promise.resolve(cached);

  const pending = inflight.get(url);
  if (pending) return pending;

  const p = invoke<string>("fetch_image_data_url", { url })
    .then((dataUrl) => {
      resolvedCache.set(url, dataUrl);
      inflight.delete(url);
      return dataUrl;
    })
    .catch((err) => {
      inflight.delete(url);
      throw err;
    });

  inflight.set(url, p);
  return p;
}

interface CoverImageProps {
  src?: string | null;
  ytId?: string;
  alt?: string;
  className?: string;
  iconClassName?: string;
}

export function CoverImage({
  src,
  ytId,
  alt = "",
  className = "h-full w-full object-cover",
  iconClassName = "h-5 w-5 text-white/40",
}: CoverImageProps) {
  const initialSrc = (src && resolvedCache.get(src)) || src || "";
  const [displaySrc, setDisplaySrc] = useState<string>(initialSrc);
  const [stage, setStage] = useState<number>(0);

  useEffect(() => {
    const next = (src && resolvedCache.get(src)) || src || "";
    setDisplaySrc(next);
    setStage(0);
  }, [src, ytId]);

  const handleError = async () => {
    // Stage 0 -> Fetch via Rust (bypasses WKWebView Referer / CORS blocks)
    if (stage === 0 && src && src.startsWith("http")) {
      setStage(1);
      try {
        const dataUrl = await fetchViaRustCached(src);
        setDisplaySrc(dataUrl);
        return;
      } catch {
        // continue to YT fallback
      }
    }

    // Stage 1 -> Guaranteed YouTube CDN fallback
    if (stage <= 1 && ytId) {
      setStage(2);
      const ytUrl = `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`;
      try {
        const dataUrl = await fetchViaRustCached(ytUrl);
        setDisplaySrc(dataUrl);
      } catch {
        setDisplaySrc(ytUrl);
      }
      return;
    }

    // Stage 2 -> Clean disc placeholder (never show ugly broken image box)
    setStage(3);
  };

  if (!displaySrc || stage >= 3) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-white/[0.06]">
        <Disc3 className={iconClassName} />
      </div>
    );
  }

  return (
    <img
      src={displaySrc}
      alt={alt}
      referrerPolicy="no-referrer"
      loading="lazy"
      decoding="async"
      onError={handleError}
      className={className}
    />
  );
}
