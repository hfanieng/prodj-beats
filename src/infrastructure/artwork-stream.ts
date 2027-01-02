import type { TrackEvent } from '../domain/events';
import type { LrcMatchStatus } from '../domain/lrc-match';
import type { TrackArtwork } from './library/playback';

type Track = TrackEvent['payload'];
type ArtworkIdentity = Pick<Track, 'source' | 'title' | 'artist' | 'album' | 'duration'>;

export interface ArtworkUpdate {
  key: string;
  player: number;
  cover?: TrackArtwork | null;
  lyrics?: LrcMatchStatus | null;
}

export function artworkTrackKey(track: ArtworkIdentity | null | undefined) {
  if (!track?.source || !track.title?.trim()) return null;
  const { id, player, slot } = track.source;
  return JSON.stringify([id, player, slot, track.title, track.artist ?? null, track.album ?? null, track.duration ?? null]);
}

/** Resolve once per metadata version and keep late results off a replacement deck. */
export function artworkUpdates(send: (update: ArtworkUpdate) => void,
  readCover: (track: Track) => TrackArtwork | null,
  readLyrics: (track: Track) => Promise<LrcMatchStatus>) {
  const pending = new Map<number, { key: string }>();
  return {
    clear: () => pending.clear(),
    track(event: TrackEvent) {
      const { payload: track } = event;
      const { player } = track;
      const key = artworkTrackKey(track);
      if (!key) { pending.delete(player); return; }
      if (key === pending.get(player)?.key) return;
      const version = { key };
      pending.set(player, version);
      queueMicrotask(async () => {
        if (pending.get(player) !== version) return;
        let cover: TrackArtwork | null = null;
        try { cover = readCover(track); } catch { /* Cover unavailable for this version. */ }
        send({ player, key, cover });
        const lyrics = await readLyrics(track).catch(() => null);
        if (pending.get(player) === version) send({ player, key, lyrics });
      });
    }
  };
}
