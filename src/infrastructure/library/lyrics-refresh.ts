import { DatabaseSync } from 'node:sqlite';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { z } from 'zod';
import { handleJsonCommand } from '../dmx-control-api';
import { importSyncedLyricsById } from '../lyrics-lrclib-import';
import { catalogLyrics } from './catalog';

type Options = Parameters<typeof catalogLyrics>[0] & {
  libraryPath: string;
  userAgent?: string;
  log: (message: string) => void;
  importById?: typeof importSyncedLyricsById;
};

const command = z.object({ trackId: z.number().int().positive().max(Number.MAX_SAFE_INTEGER) });

function findLinkedTrack(path: string, trackId: number) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    db.exec('PRAGMA trusted_schema=OFF; BEGIN');
    const hasLinks = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='track_lyrics_links'").get();
    return db.prepare(`SELECT t.title,t.artist,t.album,t.duration_ms AS duration,
      ${hasLinks ? '(SELECT l.lrclib_id FROM track_lyrics_links l WHERE l.track_id=t.id)' : 'NULL'} AS lrclibId
      FROM v_library_tracks t WHERE t.id=?`).get(trackId) as
      { title: string | null; artist: string | null; album: string | null; duration: number | null; lrclibId: number | null } | undefined;
  } finally { db.close(); }
}

export function libraryLyricsRefresh(options: Options) {
  const pending = new Set<number>();
  const importById = options.importById ?? importSyncedLyricsById;
  return (request: IncomingMessage, response: ServerResponse) =>
    handleJsonCommand(request, response, command, async ({ trackId }) => {
      if (pending.has(trackId)) return 429;
      pending.add(trackId);
      try {
        const track = findLinkedTrack(options.libraryPath, trackId);
        if (!track) return 404;
        if (!track.lrclibId || !track.title || !track.artist || !track.duration) return 409;
        if ((await catalogLyrics(options))(track)) return 204;

        const prefix = `[Lyrics] Library ${trackId} · LRCLIB ${track.lrclibId}`;
        const result = await importById(track.lrclibId, {
          cachePath: options.cachePath,
          userAgent: options.userAgent,
          expectedTrack: track,
          onJson: payload => {
            options.log(`${prefix} · JSON ${JSON.stringify(payload)}`);
            if (payload && typeof payload === 'object' && 'syncedLyrics' in payload &&
                typeof payload.syncedLyrics === 'string' && payload.syncedLyrics.length > 0) {
              options.log(`${prefix} · syncedLyrics\n${payload.syncedLyrics}`);
            }
          },
        });
        if (result.status === 'matched') {
          options.log(`${prefix} · ${result.timestamps} Zeitmarken lokal verfügbar`);
          return 204;
        }
        options.log(`${prefix} · Import abgelehnt (${result.status})`);
        if (result.status === 'mismatch') return 409;
        return 422;
      } catch {
        options.log(`[Lyrics] Import für Library-Track ${trackId} fehlgeschlagen.`);
        return 503;
      } finally {
        pending.delete(trackId);
      }
    });
}
