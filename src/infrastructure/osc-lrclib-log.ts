import type { EventObserver } from '../application/event-source';
import { trackEventSchema } from '../domain/events';
import type { openPlaybackLibrary } from './library/playback';
import { saveMissingLrclibId } from './library/track-lyrics-links';
import { matchLrclibId } from './lrclib';

type FindLyricsLink = ReturnType<typeof openPlaybackLibrary>['findLyricsLink'];
type UnlinkedTrack = Extract<ReturnType<FindLyricsLink>, { status: 'not-linked' }>;
type LookupResult = Awaited<ReturnType<typeof matchLrclibId>> | { status: 'changed' };
const linkLabels = {
  waiting: 'Titel, Interpret oder Dauer fehlen',
  unavailable: 'Library nicht verfügbar',
  ambiguous: 'Library-Zuordnung mehrdeutig',
  unmatched: 'kein Library-Treffer',
  'not-linked': 'keine LRCLIB-ID hinterlegt',
};
const lookupLabels = {
  ambiguous: 'mehrere passend lange LRCLIB-Fassungen',
  'not-found': 'keine exakt passende LRCLIB-Fassung',
  unavailable: 'LRCLIB-Suche nicht verfügbar',
  changed: 'Library-Eintrag oder LRCLIB-Link wurde zwischenzeitlich geändert',
};

export function resolveOscLrclibId(libraryPath: string, options: Parameters<typeof matchLrclibId>[1] = {}) {
  const pending = new Map<number, Promise<LookupResult>>();
  return ({ trackId, track }: UnlinkedTrack) => {
    const existing = pending.get(trackId);
    if (existing) return existing;
    const request = matchLrclibId(track, options).then<LookupResult>(result => {
      if (result.status !== 'matched') return result;
      if (options.signal?.aborted) return { status: 'unavailable' };
      return saveMissingLrclibId(libraryPath, trackId, track, result.id) ? result : { status: 'changed' };
    }).finally(() => pending.delete(trackId));
    pending.set(trackId, request);
    return request;
  };
}

export function oscLrclibLog(findLink: FindLyricsLink | undefined, log: (message: string) => void,
  resolveId?: ReturnType<typeof resolveOscLrclibId>): EventObserver {
  const decks = new Map<number, { signature: string; trackId: number | undefined; message: string; lookup?: number }>();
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
      const prefix = `[djay OSC] D${player} · ${name} · LRCLIB`;
      const lookup = resolveId && link.status === 'not-linked' && link.track.album?.trim() ? link.trackId : undefined;
      const alreadySearching = previous?.trackId === trackId && previous?.lookup === lookup;
      const detail = link.status === 'linked' ? ` ${link.id} · automatisch zugeordnet`
        : lookup !== undefined ? ' · Metadatensuche gestartet' : ` · ${linkLabels[link.status]}`;
      const message = lookup !== undefined && alreadySearching && previous ? previous.message : `${prefix}${detail}`;
      if (message !== previous?.message || trackId !== previous.trackId) log(message);
      decks.set(player, { signature, trackId, message, lookup });
      if (resolveId && link.status === 'not-linked' && lookup !== undefined && !alreadySearching) {
        const report = (result: LookupResult) => {
          const current = decks.get(player);
          if (!current || current.trackId !== trackId || current.lookup !== lookup) return;
          current.message = result.status === 'matched'
            ? `${prefix} ${result.id} · automatisch zugeordnet und gespeichert`
            : `${prefix} · ${lookupLabels[result.status]}`;
          log(current.message);
        };
        void resolveId(link).then(report, () => report({ status: 'unavailable' }));
      }
    },
    status(status) { if (status !== 'live') decks.clear(); },
    error() {},
  };
}
