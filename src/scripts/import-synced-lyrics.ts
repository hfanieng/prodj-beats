import { resolve } from 'node:path';
import { openPlaybackLibrary } from '../infrastructure/library/playback';
import { importSyncedLyrics, importSyncedLyricsById } from '../infrastructure/lyrics-lrclib-import';

const libraryPath = resolve(process.env.PRODJ_LIBRARY_PATH?.trim() || '.local/library.sqlite');
const cachePath = resolve('.local/lyrics.sqlite');

const idArg = process.argv[2]?.trim();

if (idArg) {
  const id = Number(idArg);
  if (!Number.isSafeInteger(id) || id <= 0) {
    console.error('Bitte eine gültige LRCLIB-ID übergeben, z. B. npm run lyrics:id:syncedLyrics -- 3396226');
    process.exitCode = 1;
  } else {
    const result = await importSyncedLyricsById(id, {
      cachePath,
      userAgent: process.env.PRODJ_LRCLIB_USER_AGENT
    });
    if (result.status === 'matched') {
      console.log(`LRCLIB syncedLyrics importiert · ID: ${result.id} · ${result.track.artist} — ${result.track.title} · Zeitmarken: ${result.timestamps} · ${result.changed ? 'geändert' : 'unverändert'}`);
    } else if (result.status === 'invalid-record') {
      console.error(`LRCLIB-ID ${result.id} liefert keine vollständigen Track-Metadaten für den Cache (${result.reason}).`);
      process.exitCode = 1;
    } else if (result.status === 'mismatch') {
      console.error(`Die LRCLIB-Antwort passt nicht zur angeforderten ID ${id}.`);
      process.exitCode = 1;
    } else {
      console.error(`Keine verwertbaren syncedLyrics für LRCLIB-ID ${id} gefunden.`);
      process.exitCode = 1;
    }
  }
} else {
  const library = openPlaybackLibrary(libraryPath);
  try {
    const summary = await importSyncedLyrics(library.lyricsTracks(), {
      cachePath,
      userAgent: process.env.PRODJ_LRCLIB_USER_AGENT
    });
    console.log(`LRCLIB syncedLyrics importiert · Tracks: ${summary.total} · übersprungen: ${summary.skipped} · Treffer: ${summary.matched} · geändert: ${summary.changed} · unverändert: ${summary.unchanged} · mehrdeutig: ${summary.ambiguous} · ohne Treffer: ${summary.notFound}`);
  } finally {
    library.close();
  }
}
