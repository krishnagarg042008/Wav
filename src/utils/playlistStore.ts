export interface PlaylistTrack {
  id: string;
  source: "ytmusic" | "local";
  ytId?: string;
  localUrl?: string;
  localPath?: string;
  format?: string;
  title: string;
  artist: string;
  album?: string;
  durationText: string;
  thumbnail?: string;
}

export interface UserPlaylist {
  id: string;
  name: string;
  source: "Wav" | "Spotify" | "Apple Music" | "YouTube Music";
  createdAt: number;
  tracks: PlaylistTrack[];
}

const PLAYLISTS_KEY = "dhwave_playlists_v1";

function isValidTrack(raw: unknown): raw is PlaylistTrack {
  if (!raw || typeof raw !== "object") return false;
  const t = raw as Partial<PlaylistTrack>;
  return (
    typeof t.id === "string" &&
    (t.source === "ytmusic" || t.source === "local") &&
    typeof t.title === "string" &&
    typeof t.artist === "string"
  );
}

export function loadPlaylists(): UserPlaylist[] {
  try {
    const raw = localStorage.getItem(PLAYLISTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((p): p is UserPlaylist => Boolean(p && typeof p === "object" && typeof p.id === "string" && typeof p.name === "string"))
      .map((p) => ({
        ...p,
        createdAt: typeof p.createdAt === "number" && isFinite(p.createdAt) ? p.createdAt : Date.now(),
        tracks: Array.isArray(p.tracks) ? p.tracks.filter(isValidTrack) : [],
      }));
  } catch {
    return [];
  }
}

export function savePlaylists(lists: UserPlaylist[]) {
  try {
    localStorage.setItem(PLAYLISTS_KEY, JSON.stringify(lists));
  } catch {
    // ignore quota errors
  }
}

export function createPlaylist(
  name: string,
  source: UserPlaylist["source"] = "Wav",
  tracks: PlaylistTrack[] = []
): UserPlaylist[] {
  const lists = loadPlaylists();
  const next: UserPlaylist = {
    id: `pl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: name.trim() || "Untitled Playlist",
    source,
    createdAt: Date.now(),
    tracks,
  };
  const updated = [next, ...lists];
  savePlaylists(updated);
  return updated;
}

export function deletePlaylist(playlistId: string): UserPlaylist[] {
  const updated = loadPlaylists().filter((p) => p.id !== playlistId);
  savePlaylists(updated);
  return updated;
}

export function addTrackToPlaylist(
  playlistId: string,
  track: PlaylistTrack
): UserPlaylist[] {
  const updated = loadPlaylists().map((p) => {
    if (p.id !== playlistId) return p;
    const exists = p.tracks.some((t) => {
      if (t.ytId && track.ytId) return t.ytId === track.ytId;
      if (t.localPath && track.localPath) return t.localPath === track.localPath;
      return (
        t.source === track.source &&
        t.title.toLowerCase() === track.title.toLowerCase() &&
        t.artist.toLowerCase() === track.artist.toLowerCase()
      );
    });
    if (exists) return p;
    return { ...p, tracks: [...p.tracks, track] };
  });
  savePlaylists(updated);
  return updated;
}

export function removeTrackFromPlaylist(
  playlistId: string,
  trackIndex: number
): UserPlaylist[] {
  const updated = loadPlaylists().map((p) => {
    if (p.id !== playlistId) return p;
    return { ...p, tracks: p.tracks.filter((_, i) => i !== trackIndex) };
  });
  savePlaylists(updated);
  return updated;
}
