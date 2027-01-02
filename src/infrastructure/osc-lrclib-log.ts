import type { EventObserver } from '../application/event-source';
import { trackEventSchema } from '../domain/events';
import type { openPlaybackLibrary } from './library/playback';

type FindLyricsLink = ReturnType<typeof openPlaybackLibrary>['findLyricsLink'];
const linkLabels = {
  waiting: 'Titel, Interpret oder Dauer fehlen',
  unavailable: 'Library nicht verfügbar',
  ambiguous: 'Library-Zuordnung mehrdeutig',
  unmatched: 'kein Library-Treffer',
  'not-linked': 'keine LRCLIB-ID hinterlegt',
};

export function oscLrclibLog(findLink: FindLyricsLink | undefined, log: (message: string) => void): EventObserver {
  const decks = new Map<number, { signature: string; trackId: number | undefined; message: string }>();
  return {
    event(raw) {
      if (!raw || typeof raw !== 'object' || !('type' in raw) || raw.type !== 'track') return;
      const parsed = trackEventSchema.safeParse(raw);
      if (!parsed.success) return;
      const track = parsed.data.payload;
      const { player, source, title, artist, album, duration } = track;
      const trackId = source?.id;
      const signature = JSON.stringify([trackId, title, artist, album, duration]);
      const previous = decks.get(player);
      if (previous?.signature === signature) return;

      let link: ReturnType<FindLyricsLink> = { status: 'waiting' };
      if (title && artist && duration) {
        link = { status: 'unavailable' };
        try { link = findLink?.(track) ?? link; }
        catch { /* A Library read failure must not interrupt OSC reception. */ }
      }
      const name = JSON.stringify(title || 'Trackdaten …').slice(1, -1);
      const detail = link.status === 'linked' ? ` ${link.id} · automatisch zugeordnet` : ` · ${linkLabels[link.status]}`;
      const message = `[djay OSC] D${player} · ${name} · LRCLIB${detail}`;
      if (message !== previous?.message || trackId !== previous.trackId) log(message);
      decks.set(player, { signature, trackId, message });
    },
    status(status) { if (status !== 'live') decks.clear(); },
    error() {},
  };
}
