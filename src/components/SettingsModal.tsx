import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  CheckCircle2,
  Download,
  Gamepad2,
  Loader2,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";

export interface UpdateInfo {
  current_version: string;
  latest_version: string;
  has_update: boolean;
  release_notes: string;
  download_url?: string | null;
  sha256?: string | null;
  release_page_url: string;
}

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  discordEnabled: boolean;
  setDiscordEnabled: (v: boolean) => void;
  discordClientId: string;
  setDiscordClientId: (v: string) => void;
  crossfadeEnabled: boolean;
  setCrossfadeEnabled: (v: boolean) => void;
  crossfadeSec: number;
  setCrossfadeSec: (v: number) => void;
  updateInfo: UpdateInfo | null;
  onUpdateInfo: (info: UpdateInfo | null) => void;
  onToast: (msg: string) => void;
}

export function SettingsModal({
  open,
  onClose,
  discordEnabled,
  setDiscordEnabled,
  discordClientId,
  setDiscordClientId,
  crossfadeEnabled,
  setCrossfadeEnabled,
  crossfadeSec,
  setCrossfadeSec,
  updateInfo,
  onUpdateInfo,
  onToast,
}: SettingsModalProps) {
  const [checking, setChecking] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [progressText, setProgressText] = useState("");

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    const unlisten = listen<{ status: string; percent: number }>(
      "wav-update-progress",
      (e) => {
        setProgressText(`${e.payload.status} (${e.payload.percent}%)`);
      }
    );
    return () => {
      window.removeEventListener("keydown", onKey);
      unlisten.then((fn) => fn()).catch(() => {});
    };
  }, [open, onClose]);

  if (!open) return null;

  const handleCheck = async () => {
    setChecking(true);
    try {
      const info = await invoke<UpdateInfo>("check_for_update");
      onUpdateInfo(info);
      onToast(
        info.has_update
          ? `Wav v${info.latest_version} available!`
          : `Wav v${info.current_version} is up to date.`
      );
    } catch (e) {
      onToast("Update check failed: " + String(e));
    } finally {
      setChecking(false);
    }
  };

  const handleInstall = async () => {
    if (!updateInfo?.download_url) return;
    setInstalling(true);
    setProgressText("Starting download...");
    try {
      const res = await invoke<string>("install_app_update", {
        downloadUrl: updateInfo.download_url,
        expectedSha256: updateInfo.sha256 ?? null,
      });
      onToast(res);
    } catch (e) {
      onToast("Install failed: " + String(e));
      setInstalling(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xl flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-3xl border border-white/15 bg-[#111216]/95 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <SlidersHorizontal className="w-4 h-4 text-white/80" />
            <h3 className="text-sm font-semibold text-white">Wav Native Settings</h3>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-white/10 text-white/60 hover:text-white transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5 max-h-[75vh] overflow-y-auto">
          <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-sky-300" />
                <span className="text-xs font-semibold text-white">
                  Software Updates
                </span>
              </div>
              <span className="text-[11px] text-white/45">
                v{updateInfo?.current_version || "1.1.2"}
              </span>
            </div>

            {updateInfo?.has_update ? (
              <div className="space-y-2.5">
                <p className="text-xs text-emerald-300 font-medium">
                  Wav v{updateInfo.latest_version} is ready to install!
                </p>
                {progressText && (
                  <p className="text-[11px] text-white/65">{progressText}</p>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={handleInstall}
                    disabled={installing || !updateInfo.download_url}
                    className="px-4 py-2 rounded-xl bg-white text-black text-xs font-semibold inline-flex items-center gap-2 hover:bg-white/90 disabled:opacity-50 transition"
                  >
                    {installing ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {installing ? "Updating..." : "Download & Relaunch"}
                    </span>
                  </button>
                  <button
                    onClick={() => openUrl(updateInfo.release_page_url).catch(() => {})}
                    className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs text-white/85 transition"
                  >
                    Release Page
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-3">
                <p className="text-xs text-white/55 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                  <span>
                    {updateInfo
                      ? "You are on the latest version"
                      : "Check GitHub Releases for updates"}
                  </span>
                </p>
                <button
                  onClick={handleCheck}
                  disabled={checking}
                  className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-xs text-white inline-flex items-center gap-1.5 transition"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${checking ? "animate-spin" : ""}`} />
                  <span>Check Now</span>
                </button>
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs font-semibold text-white">Smooth Crossfade</p>
                <p className="text-[11px] text-white/50">
                  Track khatam hone par smooth volume fade-out & fade-in
                </p>
              </div>
              <button
                onClick={() => setCrossfadeEnabled(!crossfadeEnabled)}
                className={`w-11 h-6 rounded-full transition p-0.5 ${
                  crossfadeEnabled ? "bg-emerald-400" : "bg-white/15"
                }`}
              >
                <div
                  className={`w-5 h-5 rounded-full bg-white shadow transition-transform ${
                    crossfadeEnabled ? "translate-x-5" : "translate-x-0"
                  }`}
                />
              </button>
            </div>
            {crossfadeEnabled && (
              <div className="space-y-1">
                <div className="flex justify-between text-[11px] text-white/60">
                  <span>Crossfade Duration</span>
                  <span className="font-semibold text-white">{crossfadeSec}s</span>
                </div>
                <input
                  type="range"
                  min={2}
                  max={8}
                  step={1}
                  value={crossfadeSec}
                  onChange={(e) => setCrossfadeSec(Number(e.target.value))}
                  className="w-full accent-white"
                />
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Gamepad2 className="w-4 h-4 text-indigo-300" />
                <div>
                  <p className="text-xs font-semibold text-white">
                    Discord Rich Presence
                  </p>
                  <p className="text-[11px] text-white/50">
                    Shows &quot;Listening to [Song] on Wav&quot; with cover & live timer
                  </p>
                </div>
              </div>
              <button
                onClick={() => setDiscordEnabled(!discordEnabled)}
                className={`w-11 h-6 rounded-full transition p-0.5 ${
                  discordEnabled ? "bg-indigo-400" : "bg-white/15"
                }`}
              >
                <div
                  className={`w-5 h-5 rounded-full bg-white shadow transition-transform ${
                    discordEnabled ? "translate-x-5" : "translate-x-0"
                  }`}
                />
              </button>
            </div>
            <div className="space-y-1">
              <label className="text-[11px] text-white/55">
                Discord Application (Client) ID
              </label>
              <input
                value={discordClientId}
                onChange={(e) => setDiscordClientId(e.target.value)}
                placeholder="Paste your Discord App Client ID"
                className="w-full px-3 py-2 rounded-xl bg-black/35 border border-white/10 text-xs text-white placeholder:text-white/30 focus:outline-none focus:border-white/30"
              />
              <p className="text-[10px] text-white/40">
                discord.com/developers/applications me &quot;Wav&quot; naam se free app banao aur Application ID yahan paste kar do.
              </p>
            </div>
          </div>

          <p className="text-[11px] text-white/40 text-center">
            Media Keys, AirPods Controls, aur Menu Bar Tray hamesha automatically active rehte hain.
          </p>
        </div>
      </div>
    </div>
  );
}
