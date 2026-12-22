import { useState } from "react";
import {
  Check,
  Copy,
  LogOut,
  Radio,
  Send,
  Sparkles,
  Users,
} from "lucide-react";

export interface JamChatMessage {
  id: string;
  sender: string;
  text: string;
  ts: number;
}

interface JamRoomPanelProps {
  roomCode: string | null;
  role: "host" | "guest" | null;
  userName: string;
  setUserName: (name: string) => void;
  peers: string[];
  messages: JamChatMessage[];
  currentTrackTitle?: string;
  onCreateRoom: () => void;
  onJoinRoom: (code: string) => void;
  onLeaveRoom: () => void;
  onSendChat: (text: string) => void;
  onForceSync: () => void;
}

export function JamRoomPanel({
  roomCode,
  role,
  userName,
  setUserName,
  peers,
  messages,
  currentTrackTitle,
  onCreateRoom,
  onJoinRoom,
  onLeaveRoom,
  onSendChat,
  onForceSync,
}: JamRoomPanelProps) {
  const [joinInput, setJoinInput] = useState("");
  const [chatInput, setChatInput] = useState("");
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    if (!roomCode) return;
    navigator.clipboard.writeText(roomCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="space-y-5 pb-10 max-w-3xl">
      <div>
        <p className="text-[11px] uppercase tracking-[0.2em] text-white/45 font-semibold">
          Real-Time Listen Together
        </p>
        <h2 className="text-2xl font-bold tracking-tight text-white mt-0.5">
          Wav Jam Room
        </h2>
        <p className="text-xs text-white/55 mt-1">
          Ek short room code share karo — doston ke Mac aur Windows par exact same second par synced music chalega.
        </p>
      </div>

      {!roomCode ? (
        <div className="grid sm:grid-cols-2 gap-4">
          <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-5 space-y-4">
            <div className="flex items-center gap-2 text-white">
              <Sparkles className="w-4 h-4 text-sky-300" />
              <h3 className="font-semibold text-sm">Host a Jam Session</h3>
            </div>
            <div className="space-y-1.5">
              <label className="text-[11px] text-white/55">Your Display Name</label>
              <input
                value={userName}
                onChange={(e) => setUserName(e.target.value)}
                placeholder="Krishna"
                className="w-full px-3 py-2 rounded-xl bg-black/30 border border-white/10 text-sm text-white focus:outline-none focus:border-white/30"
              />
            </div>
            <button
              onClick={onCreateRoom}
              className="w-full py-2.5 rounded-xl bg-white text-black text-xs font-semibold hover:bg-white/90 transition flex items-center justify-center gap-2"
            >
              <Radio className="w-4 h-4" />
              <span>Start New Jam Room</span>
            </button>
          </div>

          <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-5 space-y-4">
            <div className="flex items-center gap-2 text-white">
              <Users className="w-4 h-4 text-emerald-300" />
              <h3 className="font-semibold text-sm">Join a Friend&apos;s Room</h3>
            </div>
            <div className="space-y-1.5">
              <label className="text-[11px] text-white/55">Room Code</label>
              <input
                value={joinInput}
                onChange={(e) => setJoinInput(e.target.value.toUpperCase())}
                placeholder="e.g. WAV-7K2M"
                className="w-full px-3 py-2 rounded-xl bg-black/30 border border-white/10 text-sm text-white tracking-wider uppercase focus:outline-none focus:border-white/30"
              />
            </div>
            <button
              onClick={() => {
                if (joinInput.trim()) onJoinRoom(joinInput.trim());
              }}
              disabled={!joinInput.trim()}
              className="w-full py-2.5 rounded-xl bg-white/15 hover:bg-white/20 disabled:opacity-40 text-white text-xs font-semibold transition"
            >
              Join & Sync Playback
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="rounded-2xl border border-emerald-400/25 bg-emerald-500/[0.08] p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-400/20 flex items-center justify-center">
                <Radio className="w-5 h-5 text-emerald-300 animate-pulse" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-lg font-bold tracking-widest text-white">
                    {roomCode}
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-white/15 text-[10px] uppercase font-semibold text-white">
                    {role === "host" ? "Host" : "Synced Guest"}
                  </span>
                </div>
                <p className="text-xs text-white/60">
                  {currentTrackTitle
                    ? `Live: ${currentTrackTitle}`
                    : "Play any YouTube Music track to sync everyone"}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={handleCopy}
                className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-xs text-white flex items-center gap-1.5 transition"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? "Copied!" : "Copy Code"}</span>
              </button>
              {role === "host" && (
                <button
                  onClick={onForceSync}
                  className="px-3 py-1.5 rounded-xl bg-white text-black text-xs font-semibold hover:bg-white/90 transition"
                >
                  Sync Now
                </button>
              )}
              <button
                onClick={onLeaveRoom}
                className="px-3 py-1.5 rounded-xl bg-red-500/20 hover:bg-red-500/30 text-red-200 text-xs flex items-center gap-1.5 transition"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Leave</span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-white/45 flex items-center gap-1">
              <Users className="w-3.5 h-3.5" /> In Room:
            </span>
            {[userName || "You", ...peers.filter((p) => p !== (userName || "You"))].map((p) => (
              <span
                key={p}
                className="px-2.5 py-0.5 rounded-full bg-white/10 text-xs text-white/85"
              >
                {p}
              </span>
            ))}
          </div>

          <div className="rounded-2xl border border-white/10 bg-white/[0.03] overflow-hidden">
            <div className="h-56 overflow-y-auto p-4 space-y-2">
              {messages.length === 0 ? (
                <p className="text-xs text-white/35 text-center pt-16">
                  Room active! Doston ko code share karo ya chat karo.
                </p>
              ) : (
                messages.map((m) => (
                  <div key={m.id} className="text-xs">
                    <span className="font-semibold text-white/90">{m.sender}: </span>
                    <span className="text-white/70">{m.text}</span>
                  </div>
                ))
              )}
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!chatInput.trim()) return;
                onSendChat(chatInput.trim());
                setChatInput("");
              }}
              className="border-t border-white/10 p-2.5 flex gap-2"
            >
              <input
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="Drop a message in the Jam Room..."
                className="flex-1 px-3 py-1.5 rounded-lg bg-white/[0.06] text-xs text-white placeholder:text-white/35 focus:outline-none"
              />
              <button
                type="submit"
                className="px-3 py-1.5 rounded-lg bg-white text-black text-xs font-semibold flex items-center gap-1"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Send</span>
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
