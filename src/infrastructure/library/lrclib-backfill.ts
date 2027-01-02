import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import { matchLrclibId } from '../lrclib';
import { saveMissingLrclibId } from './track-lyrics-links';

type Track = { id: number; title: string | null; artist: string | null; album: string | null; duration: number | null };
type Options = {
  limit?: number;
  write?: boolean;
  lookup: (track: Track) => ReturnType<typeof matchLrclibId>;
  log: (message: string) => void;
  wait?: (ms: number) => Promise<void>;
};

const requestIntervalMs = 2_000;
const maxRetryWaitMs = 60_000;

function missingLinks(path: string, limit: number | undefined) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return db.prepare(`SELECT t.id,t.title,t.artist,t.album,t.duration_ms AS duration
      FROM v_library_tracks t JOIN libraries l ON l.id=t.library_id
      WHERE l.source_type='rekordbox'
        AND NOT EXISTS (SELECT 1 FROM track_lyrics_links link WHERE link.track_id=t.id)
      ORDER BY t.id LIMIT ?`).all(limit ?? -1) as unknown as Track[];
  } finally { db.close(); }
}

export async function backfillLrclibIds(path: string, { limit, write, lookup, log, wait = sleep }: Options) {
  const tracks = missingLinks(path, limit);
  const summary = { selected: tracks.length, checked: 0, matched: 0, saved: 0, open: 0, stopped: false };
  let queried = false;
  for (const track of tracks) {
    const report = (message: string) => log(`Library ${track.id} · ${message}`);
    summary.checked++;
    if (!track.title?.trim() || !track.artist?.trim() || !track.album?.trim() || !track.duration ||
        !Number.isSafeInteger(track.duration) || track.duration <= 0) {
      report('Titel, Interpret, Album oder Dauer fehlen');
      summary.open++;
      continue;
    }

    if (queried) await wait(requestIntervalMs);
    queried = true;
    let result = await lookup(track);
    if (result.status === 'unavailable' && result.retryAfterMs !== undefined && result.retryAfterMs <= maxRetryWaitMs) {
      const delay = Math.max(requestIntervalMs, result.retryAfterMs);
      report(`LRCLIB bittet um Pause von ${Math.ceil(delay / 1000)} s · ein neuer Versuch folgt`);
      await wait(delay);
      result = await lookup(track);
    }

    if (result.status === 'unavailable') {
      const resume = result.retryAfterMs === undefined ? '' : ` · frühestens in ${Math.ceil(result.retryAfterMs / 1000)} s erneut starten`;
      report(`LRCLIB-Suche nicht verfügbar · Lauf unterbrochen${resume}`);
      summary.open++;
      summary.stopped = true;
      break;
    }
    if (result.status !== 'matched') {
      report(result.status === 'ambiguous' ? 'LRCLIB-Treffer mehrdeutig' : 'kein exakt passender LRCLIB-Treffer');
      summary.open++;
      continue;
    }
    summary.matched++;
    if (!write) {
      report(`LRCLIB ${result.id} · eindeutiger Treffer`);
      continue;
    }
    if (saveMissingLrclibId(path, track.id, track, result.id)) {
      report(`LRCLIB ${result.id} · gespeichert`);
      summary.saved++;
    } else {
      report('Library-Eintrag oder LRCLIB-Link wurde zwischenzeitlich geändert');
      summary.open++;
    }
  }
  return summary;
}
