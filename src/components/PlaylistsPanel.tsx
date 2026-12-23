import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  ArrowLeft,
  Disc3,
  Download,
  Library,
  Link2,
  ListStart,
  Loader2,
  Play,
  Plus,
  Shuffle,
  Trash2,
  X,
} from "lucide-react";
import { PlaylistTrack, UserPlaylist } from "../utils/playlistStore";
import { CoverImage } from "./CoverImage";
import { RawMusicTrack } from "../utils/homeFeed";

interface ImportedTrackSeed {
  title: string;
  artist: string;
}

interface ImportedPlaylistResp {
  name: string;
  source: "Spotify" | "Apple Music" | "YouTube Music";
  resolved: RawMusicTrack[];
  pending: ImportedTrackSeed[];
}

interface PlaylistsPanelProps {
  playlists: UserPlaylist[];
  onCreatePlaylist: (
    name: string,
    source?: UserPlaylist["source"],
    tracks?: PlaylistTrack[]
  ) => void;
  onDeletePlaylist: (id: string) => void;
  onRemoveTrack: (playlistId: string, index: number) => void;
  onPlayPlaylist: (tracks: PlaylistTrack[], startIndex?: number, shuffle?: boolean) => void;
  onPlayNextTrack: (track: PlaylistTrack) => void;
}

function rawToPlaylistTrack(r: RawMusicTrack): PlaylistTrack {
  return {
    id: `ytm-${r.id}-${Math.random().toString(36).slice(2, 7)}`,
    source: "ytmusic",
    ytId: r.id,
    title: r.title,
    artist: r.artist,
    album: r.album,
    durationText: r.duration,
    thumbnail: r.thumbnail,
  };
}

export function PlaylistsPanel({
  playlists,
  onCreatePlaylist,
  onDeletePlaylist,
  onRemoveTrack,
  onPlayPlaylist,
  onPlayNextTrack,
}: PlaylistsPanelProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState("");

  const [showImport, setShowImport] = useState(false);
  const [importUrl, setImportUrl] = useState("");
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const importCancelRef = useRef(false);
  const importReqIdRef = useRef(0);

  useEffect(() => {
    return () => {
      importCancelRef.current = true;
      importReqIdRef.current += 1;
    };
  }, []);

  const selectedPlaylist = playlists.find((p) => p.id === selectedId) || null;

  const detectedPlatform = importUrl.includes("spotify.com")
    ? "Spotify"
    : importUrl.includes("music.apple.com")
    ? "Apple Music"
    : importUrl.includes("youtube.com") || importUrl.includes("youtu.be")
    ? "YouTube Music"
    : null;

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    onCreatePlaylist(newName.trim(), "Wav", []);
    setNewName("");
    setShowCreate(false);
  };

  const handleImport = async (e: React.FormEvent) => {
    e.preventDefault();
    const url = importUrl.trim();
    if (!url) return;

    importCancelRef.current = false;
    const reqId = ++importReqIdRef.current;
    setImporting(true);
    setImportError(null);
    setImportProgress("Reading playlist metadata...");

    try {
      const resp = await invoke<ImportedPlaylistResp>("import_playlist_url", {
        url,
      });

      if (importCancelRef.current || importReqIdRef.current !== reqId) return;
      const seenYt = new Set<string>();
      const finalTracks: PlaylistTrack[] = [];
      for (const r of resp.resolved) {
        if (r.id && !seenYt.has(r.id)) {
          seenYt.add(r.id);
          finalTracks.push(rawToPlaylistTrack(r));
        }
      }

      // For Spotify & Apple Music: match tracks to YT Music Art Tracks in fast parallel batches of 4
      if (resp.pending.length > 0) {
        const total = resp.pending.length;
        let done = 0;

        for (let i = 0; i < total; i += 4) {
          if (importCancelRef.current || importReqIdRef.current !== reqId) return;
          const batch = resp.pending.slice(i, i + 4);
          const matched = await Promise.all(
            batch.map((seed) =>
              invoke<RawMusicTrack | null>("match_yt_music_track", {
                title: seed.title,
                artist: seed.artist,
              }).catch(() => null)
            )
          );

          if (importCancelRef.current || importReqIdRef.current !== reqId) return;
          for (const m of matched) {
            if (m && m.id && !seenYt.has(m.id)) {
              seenYt.add(m.id);
              finalTracks.push(rawToPlaylistTrack(m));
            }
          }
          done = Math.min(total, i + batch.length);
          setImportProgress(
            `Matching ${resp.source} tracks on YT Music (${done}/${total})...`
          );
        }
      }

      if (importCancelRef.current || importReqIdRef.current !== reqId) return;
      if (finalTracks.length === 0) {
        setImportError("Playlist ke tracks match nahi ho paaye.");
      } else {
        onCreatePlaylist(resp.name, resp.source, finalTracks);
        setImportUrl("");
        setShowImport(false);
      }
    } catch (err) {
      if (!importCancelRef.current && importReqIdRef.current === reqId) {
        setImportError(String(err));
      }
    } finally {
      if (importReqIdRef.current === reqId) {
        setImporting(false);
        setImportProgress(null);
      }
    }
  };

  // Detail view for a selected playlist
  if (selectedPlaylist) {
    const cover = selectedPlaylist.tracks[0]?.thumbnail;
    return (
      <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-3xl border border-white/12 bg-black/20 p-6 backdrop-blur-2xl">
        <button
          onClick={() => setSelectedId(null)}
          className="mb-4 flex w-fit items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.08] px-3 py-1 text-xs font-medium text-white/85 transition hover:bg-white/20"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>All Playlists</span>
        </button>

        {/* Playlist Hero */}
        <div className="mb-5 flex flex-wrap items-center gap-5">
          <div className="h-28 w-28 shrink-0 overflow-hidden rounded-2xl border border-white/15 bg-white/10 shadow-xl">
            {cover ? (
              <CoverImage src={cover} ytId={selectedPlaylist.tracks[0]?.ytId} iconClassName="h-10 w-10 text-white/35" />
            ) : (
              <div className="flex h-full w-full items-center justify-center">
                <Library className="h-10 w-10 text-white/35" />
              </div>
            )}
          </div>

          <div className="min-w-0 flex-1">
            <span className="rounded-full border border-white/15 bg-white/10 px-2.5 py-0.5 text-[10px] font-semibold tracking-wider text-white/80 uppercase">
              {selectedPlaylist.source}
            </span>
            <h2 className="mt-1.5 truncate text-2xl font-bold tracking-tight">
              {selectedPlaylist.name}
            </h2>
            <p className="mt-0.5 text-xs text-white/55">
              {selectedPlaylist.tracks.length} songs
            </p>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                onClick={() => onPlayPlaylist(selectedPlaylist.tracks, 0, false)}
                disabled={selectedPlaylist.tracks.length === 0}
                className="flex items-center gap-1.5 rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-black shadow transition hover:opacity-90 disabled:opacity-40"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                <span>Play All</span>
              </button>
              <button
                onClick={() => onPlayPlaylist(selectedPlaylist.tracks, 0, true)}
                disabled={selectedPlaylist.tracks.length === 0}
                className="flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-white/20 disabled:opacity-40"
              >
                <Shuffle className="h-3.5 w-3.5" />
                <span>Shuffle</span>
              </button>
              <button
                onClick={() => {
                  onDeletePlaylist(selectedPlaylist.id);
                  setSelectedId(null);
                }}
                className="flex items-center gap-1 rounded-full border border-red-400/25 bg-red-500/15 px-3 py-1.5 text-xs font-medium text-red-200 transition hover:bg-red-500/30"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Delete</span>
              </button>
            </div>
          </div>
        </div>

        {/* Track List */}
        <div className="dh-scroll flex-1 space-y-1.5 overflow-y-auto pr-1">
          {selectedPlaylist.tracks.length === 0 ? (
            <p className="py-16 text-center text-sm text-white/45">
              Playlist khali hai — Home ya Search se kisi bhi gaane par + button dabake add karo.
            </p>
          ) : (
            selectedPlaylist.tracks.map((track, idx) => (
              <div
                key={`${track.id}-${idx}`}
                onClick={() =>
                  onPlayPlaylist(selectedPlaylist.tracks, idx, false)
                }
                className="group flex cursor-pointer items-center gap-3 rounded-2xl border border-transparent bg-white/[0.04] p-2.5 transition hover:border-white/15 hover:bg-white/[0.12]"
              >
                <span className="w-5 text-center text-xs text-white/40">
                  {idx + 1}
                </span>
                <div className="h-11 w-11 shrink-0 overflow-hidden rounded-xl bg-white/10">
                  {track.thumbnail ? (
                    <CoverImage
                      src={track.thumbnail}
                      ytId={track.ytId}
                      iconClassName="h-4 w-4 text-white/45"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center">
                      <Disc3 className="h-4 w-4 text-white/45" />
                    </div>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-white">
                    {track.title}
                  </p>
                  <p className="truncate text-xs text-white/55">
                    {track.artist}
                  </p>
                </div>
                <span className="text-xs tabular-nums text-white/45">
                  {track.durationText}
                </span>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onPlayNextTrack(track);
                  }}
                  title="Play Next"
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-white/80 opacity-0 transition group-hover:opacity-100 hover:bg-white/25"
                >
                  <ListStart className="h-3.5 w-3.5" />
                </button>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemoveTrack(selectedPlaylist.id, idx);
                  }}
                  title="Remove"
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-white/60 opacity-0 transition group-hover:opacity-100 hover:bg-red-500/30 hover:text-white"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))
          )}
        </div>
      </section>
    );
  }

  return (
    <section className="dh-scroll flex-1 space-y-6 overflow-y-auto rounded-3xl border border-white/12 bg-black/20 p-6 backdrop-blur-2xl">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-[11px] font-medium tracking-widest text-white/50 uppercase">
            Library & Universal Importer
          </p>
          <h2 className="text-xl font-bold tracking-tight">Your Playlists</h2>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => {
              setShowImport((v) => !v);
              setShowCreate(false);
            }}
            className="flex items-center gap-1.5 rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-black shadow transition hover:opacity-90"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Import (Spotify / Apple / YT)</span>
          </button>
          <button
            onClick={() => {
              setShowCreate((v) => !v);
              setShowImport(false);
            }}
            className="flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-white/20"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>New Playlist</span>
          </button>
        </div>
      </div>

      {/* Create New Playlist Box */}
      {showCreate && (
        <form
          onSubmit={handleCreate}
          className="flex items-center gap-2 rounded-2xl border border-white/15 bg-white/[0.07] p-3"
        >
          <input
            type="text"
            autoFocus
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Playlist ka naam (e.g., Late Night Drive)..."
            className="flex-1 bg-transparent px-2 text-sm text-white placeholder-white/45 outline-none"
          />
          <button
            type="submit"
            className="rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-black"
          >
            Create
          </button>
          <button
            type="button"
            onClick={() => setShowCreate(false)}
            className="rounded-full p-1.5 text-white/60 hover:bg-white/15 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </form>
      )}

      {/* Universal Playlist Importer Box */}
      {showImport && (
        <form
          onSubmit={handleImport}
          className="space-y-3 rounded-3xl border border-white/20 bg-white/[0.08] p-5"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Link2 className="h-4 w-4 text-white/85" />
              <h3 className="text-sm font-semibold">
                Import from Spotify, Apple Music, or YouTube Music
              </h3>
            </div>
            <button
              type="button"
              onClick={() => {
                importCancelRef.current = true;
                importReqIdRef.current += 1;
                setImporting(false);
                setImportProgress(null);
                setShowImport(false);
              }}
              className="rounded-full p-1 text-white/60 hover:bg-white/15 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5 text-[10px] font-semibold">
            <span
              className={`rounded-full border px-2.5 py-0.5 ${
                detectedPlatform === "Spotify"
                  ? "border-emerald-400 bg-emerald-500/25 text-emerald-100"
                  : "border-white/15 bg-white/5 text-white/55"
              }`}
            >
              Spotify Public Link
            </span>
            <span
              className={`rounded-full border px-2.5 py-0.5 ${
                detectedPlatform === "Apple Music"
                  ? "border-pink-400 bg-pink-500/25 text-pink-100"
                  : "border-white/15 bg-white/5 text-white/55"
              }`}
            >
              Apple Music Link
            </span>
            <span
              className={`rounded-full border px-2.5 py-0.5 ${
                detectedPlatform === "YouTube Music"
                  ? "border-red-400 bg-red-500/25 text-red-100"
                  : "border-white/15 bg-white/5 text-white/55"
              }`}
            >
              YouTube Music Link
            </span>
          </div>

          <div className="flex gap-2">
            <input
              type="url"
              required
              value={importUrl}
              onChange={(e) => setImportUrl(e.target.value)}
              placeholder="Paste public playlist URL (open.spotify.com / music.apple.com / music.youtube.com)..."
              className="flex-1 rounded-2xl border border-white/15 bg-black/30 px-4 py-2.5 text-xs text-white placeholder-white/40 outline-none focus:border-white/35"
            />
            <button
              type="submit"
              disabled={importing}
              className="flex items-center gap-1.5 rounded-2xl bg-white px-5 py-2.5 text-xs font-semibold text-black transition hover:opacity-90 disabled:opacity-50"
            >
              {importing ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Download className="h-4 w-4" />
              )}
              <span>{importing ? "Importing..." : "Import"}</span>
            </button>
          </div>

          {importProgress && (
            <p className="flex items-center gap-2 text-xs text-white/80">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>{importProgress}</span>
            </p>
          )}
          {importError && (
            <p className="rounded-xl border border-red-400/25 bg-red-500/15 px-3 py-2 text-xs text-red-200">
              {importError}
            </p>
          )}
        </form>
      )}

      {/* Playlists Grid */}
      {playlists.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-white/15 py-20 text-center">
          <Library className="mb-3 h-10 w-10 text-white/30" />
          <p className="text-sm font-semibold text-white/80">
            Abhi koi playlist nahi hai
          </p>
          <p className="mt-1 max-w-sm text-xs text-white/45">
            Apni nayi playlist banao ya upar se seedha Spotify, Apple Music, ya YouTube Music ka link import karo.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4">
          {playlists.map((pl) => {
            const cover = pl.tracks[0]?.thumbnail;
            return (
              <div
                key={pl.id}
                onClick={() => setSelectedId(pl.id)}
                className="group cursor-pointer rounded-2xl border border-white/[0.08] bg-white/[0.05] p-3.5 transition hover:border-white/25 hover:bg-white/[0.12]"
              >
                <div className="relative mb-3 aspect-square w-full overflow-hidden rounded-xl bg-black/30 shadow-lg">
                  {cover ? (
                    <CoverImage
                      src={cover}
                      ytId={pl.tracks[0]?.ytId}
                      alt={pl.name}
                      className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                      iconClassName="h-10 w-10 text-white/30"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center">
                      <Library className="h-10 w-10 text-white/30" />
                    </div>
                  )}

                  {pl.tracks.length > 0 && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onPlayPlaylist(pl.tracks, 0, false);
                      }}
                      className="absolute bottom-2.5 right-2.5 flex h-10 w-10 items-center justify-center rounded-full bg-white text-black opacity-0 shadow-xl transition group-hover:opacity-100"
                    >
                      <Play className="ml-0.5 h-4 w-4 fill-current" />
                    </button>
                  )}
                </div>

                <p className="truncate text-sm font-semibold text-white">
                  {pl.name}
                </p>
                <p className="mt-0.5 truncate text-xs text-white/55">
                  {pl.tracks.length} songs · {pl.source}
                </p>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
