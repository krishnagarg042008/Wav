export interface PlaylistTrack {
  id: string;
  source: "ytmusic" | "local";
  ytId?: string;
  localUrl?: string;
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
  source: "Dhwave" | "Spotify" | "Apple Music" | "YouTube Music";
  createdAt: number;
  tracks: PlaylistTrack[];
}

const PLAYLISTS_KEY = "dhwave_playlists_v1";

export function loadPlaylists(): UserPlaylist[] {
  try {
    const raw = localStorage.getItem(PLAYLISTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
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
  source: UserPlaylist["source"] = "Dhwave",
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
    const exists = p.tracks.some(
      (t) =>
        (t.ytId && track.ytId && t.ytId === track.ytId) ||
        t.title.toLowerCase() === track.title.toLowerCase()
    );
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
