import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Disc3 } from "lucide-react";

const MAX_CACHE = 150;
const resolvedCache = new Map<string, string>();
const inflight = new Map<string, Promise<string>>();

function cacheGet(key: string): string | undefined {
  const val = resolvedCache.get(key);
  if (val !== undefined) {
    resolvedCache.delete(key);
    resolvedCache.set(key, val);
  }
  return val;
}

function cacheSet(key: string, val: string) {
  if (resolvedCache.has(key)) resolvedCache.delete(key);
  resolvedCache.set(key, val);
  if (resolvedCache.size > MAX_CACHE) {
    const oldest = resolvedCache.keys().next().value;
    if (oldest !== undefined) resolvedCache.delete(oldest);
  }
}

function fetchViaRustCached(url: string): Promise<string> {
  const cached = cacheGet(url);
  if (cached) return Promise.resolve(cached);

  const pending = inflight.get(url);
  if (pending) return pending;

  const p = invoke<string>("fetch_image_data_url", { url })
    .then((dataUrl) => {
      cacheSet(url, dataUrl);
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
  const initialSrc = (src && cacheGet(src)) || src || "";
  const [displaySrc, setDisplaySrc] = useState<string>(initialSrc);
  const [stage, setStage] = useState<number>(0);
  const reqTokenRef = useRef(0);

  useEffect(() => {
    reqTokenRef.current += 1;
    const next = (src && cacheGet(src)) || src || "";
    setDisplaySrc(next);
    setStage(0);
  }, [src, ytId]);

  const handleError = async () => {
    const token = reqTokenRef.current;

    const isLoopback =
      src?.startsWith("http://127.0.0.1") || src?.startsWith("http://localhost");
    if (stage === 0 && src && src.startsWith("http") && !isLoopback) {
      setStage(1);
      try {
        const dataUrl = await fetchViaRustCached(src);
        if (reqTokenRef.current !== token) return;
        setDisplaySrc(dataUrl);
        return;
      } catch {
        // continue to YT fallback
      }
    }

    if (reqTokenRef.current !== token) return;

    if (stage <= 1 && ytId) {
      setStage(2);
      const ytUrl = `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`;
      try {
        const dataUrl = await fetchViaRustCached(ytUrl);
        if (reqTokenRef.current !== token) return;
        setDisplaySrc(dataUrl);
      } catch {
        if (reqTokenRef.current !== token) return;
        setDisplaySrc(ytUrl);
      }
      return;
    }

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
