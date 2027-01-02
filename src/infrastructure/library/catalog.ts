import { statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { isAbsolute } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DEFAULT_PAGE_SIZE } from '@hfanieng/ui/pagination-state';
import { matchLrc, normalizeLyricsField, type TrackIdentity } from '../../domain/lrc-match';
import type { LrcLine } from '../../domain/lrc';
import { readLocalLrc } from '../local-lrc';
import { matchCachedLyrics } from '../lyrics-sqlite';
import { readOscLibraryLinks, readOscLibraryPlayback, type OscLibraryObservation, type OscLibraryPlayback } from '../osc-comparison';
import { readBeatgrid } from './beatgrid';

type ReadLyrics = (track: TrackIdentity & { lrclibId?: number | null }) => { source: string; lines: readonly LrcLine[] } | null;
type LyricsSources = { cachePath: string; readDirectory: () => ReturnType<typeof readLocalLrc> };

const sortFields = {
  title: 't.title COLLATE NOCASE',
  artist: 't.artist COLLATE NOCASE',
  album: 't.album COLLATE NOCASE',
  trackNumber: 'trackNumber',
  genre: 't.genre COLLATE NOCASE',
  durationMs: 't.duration_ms',
  bpm: 't.bpm_x100',
  key: 'key COLLATE NOCASE',
  rekordboxId: 'CAST(t.source_track_id AS INTEGER)',
  lrclibId: 'lrclibId',
} as const;

const filterFields = {
  title: 't.title',
  artist: 't.artist',
  album: 't.album',
  key: 'COALESCE(k.camelot_number || k.camelot_letter, t.musical_key)',
} as const;

export interface CatalogTrack {
  id: number;
  title: string | null;
  artist: string | null;
  album: string | null;
  trackNumber: number | null;
  genre: string | null;
  durationMs: number | null;
  bpm: number | null;
  key: string | null;
  hasBeatgrid: number;
  hasPhrases: number;
  hasWaveform: number;
  rekordboxId: string;
  lrclibId: number | null;
  hasLyrics: boolean;
  hasLighting: boolean;
  hasOsc: boolean | null;
}

export interface CatalogPage {
  tracks: CatalogTrack[];
  page: number;
  pageSize: number;
  filtered: number;
  total: number;
}

type AlbumCandidate = {
  id: number;
  albumId: number;
  disc: number;
  position: number;
  title: string | null;
  path: string;
};

function albumDuplicateIds(db: DatabaseSync, source: string, where: string, values: string[]) {
  const rows = db.prepare(`SELECT t.id, t.album_id AS albumId, t.title, t.track_number AS position,
    CASE WHEN t.disc_number > 0 THEN t.disc_number ELSE 1 END AS disc, a.file_path AS path
    ${source} JOIN audio_properties a ON a.track_id=t.id ${where}
    AND t.album_id IS NOT NULL AND t.track_number > 0 AND a.file_path IS NOT NULL
    ORDER BY t.id DESC`).all(...values) as unknown as AlbumCandidate[];
  const slots = Map.groupBy(rows, row => JSON.stringify([row.albumId, row.disc, row.position, normalizeLyricsField(row.title)]));
  const duplicates: number[] = [];
  for (const slot of slots.values()) {
    if (slot.length < 2) continue;
    const files = new Set<string>();
    for (const row of slot) {
      if (!isAbsolute(row.path)) continue;
      try {
        const file = statSync(row.path, { bigint: true, throwIfNoEntry: false });
        if (!file?.isFile()) continue;
        const identity = `${file.dev}:${file.ino}`;
        // The newest matching catalog entry represents a shared file in its album slot.
        if (files.has(identity)) duplicates.push(row.id);
        else files.add(identity);
      } catch {
        // An unavailable file cannot establish that two records refer to the same audio file.
      }
    }
  }
  return duplicates;
}

export function readLibraryCatalog(path: string, search: URLSearchParams, lyrics?: ReadLyrics,
  oscLinks?: ReadonlyMap<number, readonly OscLibraryObservation[]> | null): CatalogPage {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; BEGIN');
    db.function('catalog_contains', { deterministic: true }, (value, term) =>
      Number(typeof value === 'string' && typeof term === 'string' && value.toLowerCase().includes(term)));
    const albumFiltered = Boolean(search.get('album')?.trim());
    const sort = search.get('sort') ?? (albumFiltered ? 'album' : 'title');
    const order = Object.hasOwn(sortFields, sort) ? sortFields[sort as keyof typeof sortFields] : sortFields.title;
    const direction = search.get('direction') === 'desc' ? 'DESC' : 'ASC';
    const albumSequence = sort === 'album' ? `, t.album_id ASC NULLS LAST,
      (t.track_number IS NULL OR t.track_number <= 0) ASC,
      CASE WHEN t.disc_number > 0 THEN t.disc_number ELSE 1 END ASC, t.track_number ASC` : '';
    const requestedPage = Number(search.get('page'));
    const filters = Object.entries(filterFields).flatMap(([name, column]) => {
      const value = search.get(name)?.trim().toLowerCase().slice(0, 120);
      return value ? [{ column, value }] : [];
    });
    let where = filters.length ? 'WHERE ' + filters.map(({ column }) => `catalog_contains(${column}, ?)`).join(' AND ') : '';
    const values = filters.map(({ value }) => value);
    const hasLinks = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='track_lyrics_links'").get();
    const source = 'FROM v_library_tracks t LEFT JOIN musical_keys k ON k.id=t.musical_key_id';
    const duplicates = albumFiltered ? albumDuplicateIds(db, source, where, values) : [];
    if (duplicates.length) {
      where += ' AND t.id NOT IN (SELECT value FROM json_each(?))';
      values.push(JSON.stringify(duplicates));
    }
    const total = Number(db.prepare('SELECT count(*) AS count FROM v_library_tracks').get()?.count);
    const filtered = filters.length
      ? Number(db.prepare(`SELECT count(*) AS count ${source} ${where}`).get(...values)?.count)
      : total;
    const lastPage = Math.max(1, Math.ceil(filtered / DEFAULT_PAGE_SIZE));
    const page = Number.isSafeInteger(requestedPage) ? Math.min(lastPage, Math.max(1, requestedPage)) : 1;
    // The browser receives metadata and presence flags only.
    const records = db.prepare(`SELECT t.id, t.title, t.artist, t.album,
      CASE WHEN t.track_number > 0 THEN t.track_number END AS trackNumber, t.genre, t.duration_ms AS durationMs,
      t.bpm_x100 / 100.0 AS bpm, ${filterFields.key} AS key,
      EXISTS (SELECT 1 FROM beatgrids b WHERE b.track_id=t.id) AS hasBeatgrid,
      (SELECT s.phrase_count FROM song_structures s WHERE s.track_id=t.id) AS phraseCount,
      EXISTS (SELECT 1 FROM waveforms w WHERE w.track_id=t.id) AS hasWaveform,
      t.source_track_id AS rekordboxId,
      ${hasLinks ? '(SELECT l.lrclib_id FROM track_lyrics_links l WHERE l.track_id=t.id)' : 'NULL'} AS lrclibId
      ${source} ${where}
      ORDER BY ${order} ${direction} NULLS LAST${albumSequence}, t.id ASC LIMIT ? OFFSET ?`)
      .all(...values, DEFAULT_PAGE_SIZE, (page - 1) * DEFAULT_PAGE_SIZE) as unknown as
        (Omit<CatalogTrack, 'hasLyrics' | 'hasLighting' | 'hasPhrases' | 'hasOsc'> & { phraseCount: number | null })[];
    const tracks = records.map(({ phraseCount, ...track }) => ({ ...track,
      hasPhrases: Number(phraseCount !== null && phraseCount > 0),
      hasLighting: Boolean(track.hasBeatgrid || phraseCount !== null || track.hasWaveform),
      hasLyrics: Boolean(lyrics?.({ ...track, duration: track.durationMs })),
      hasOsc: oscLinks === null ? null : oscLinks?.has(track.id) ?? false,
    }));
    return { tracks, page, pageSize: DEFAULT_PAGE_SIZE, filtered, total };
  } finally { db.close(); }
}

export async function catalogLyrics({ cachePath, readDirectory }: LyricsSources): Promise<ReadLyrics> {
  const directory = await readDirectory();
  const files = directory.status === 'ready' ? directory.files.filter(file => file.status === 'ready') : [];
  return track => {
    if (!track.title || !track.artist || !track.duration) return null;
    const cached = matchCachedLyrics(cachePath, track, !!track.lrclibId);
    if (cached.status === 'matched' && cached.file.lines.some(line => line.text.trim())) {
      return { source: `SQLite · ${cached.file.format.toUpperCase()}`, lines: cached.file.lines };
    }
    if (cached.status === 'ambiguous') return null;
    const local = matchLrc(track, files);
    return local.status === 'matched' && local.file.lines.some(line => line.text.trim())
      ? { source: 'Lokale LRC-Datei', lines: local.file.lines } : null;
  };
}

type DetailTrack = Pick<CatalogTrack, 'id' | 'title' | 'artist' | 'album' | 'durationMs' | 'key' | 'bpm'>;
type LightingFields = Record<string, string | number | null>;

export type CatalogDetail = { track: DetailTrack; data: NonNullable<ReturnType<ReadLyrics>> }
  | { track: DetailTrack; data: {
    beatgrid?: LightingFields; structure?: LightingFields; assignment?: LightingFields;
    phrases: LightingFields[]; waveforms: LightingFields[];
  } };

export type CatalogDetailResponse = CatalogDetail & {
  oscObservations?: readonly OscLibraryObservation[] | null;
  oscPlayback?: OscLibraryPlayback;
};

export function readCatalogDetail(path: string, trackId: number, detail: 'lyrics' | 'lighting',
  lyrics?: ReadLyrics): CatalogDetail | null {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; BEGIN');
    const track = db.prepare(`SELECT t.id,t.title,t.artist,t.album,t.duration_ms AS durationMs,
      t.bpm_x100 / 100.0 AS bpm,${filterFields.key} AS key
      FROM v_library_tracks t LEFT JOIN musical_keys k ON k.id=t.musical_key_id WHERE t.id=?`)
      .get(trackId) as unknown as DetailTrack | undefined;
    if (!track) return null;
    if (detail === 'lyrics') {
      const hasLinks = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='track_lyrics_links'").get();
      const link = hasLinks
        ? db.prepare('SELECT lrclib_id AS lrclibId FROM track_lyrics_links WHERE track_id=?').get(trackId) : undefined;
      const data = lyrics?.({ ...track, duration: track.durationMs, lrclibId: link ? Number(link.lrclibId) : null });
      return data ? { track, data } : null;
    }
    const beatgrid = db.prepare(`SELECT beat_count AS beats,first_beat_ms AS firstMs,last_beat_ms AS lastMs
      FROM beatgrids WHERE track_id=?`).get(trackId) as LightingFields | undefined;
    const structure = db.prepare(`SELECT mood,lighting_bank AS bank,phrase_count AS phraseCount,end_beat AS endBeat
      FROM song_structures WHERE track_id=?`).get(trackId) as LightingFields | undefined;
    const assignment = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='view' AND name='v_track_lighting'").get()
      ? db.prepare(`SELECT bank,macro_pattern_id AS macroPatternId
        FROM v_track_lighting WHERE track_id=? AND identity_matches=1`).get(trackId) as LightingFields | undefined
      : undefined;
    const phraseRows = db.prepare(`SELECT kind,start_beat AS startBeat,end_beat_exclusive AS endBeatExclusive
      FROM phrases WHERE track_id=? ORDER BY position`).all(trackId) as LightingFields[];
    let grid: ReturnType<typeof readBeatgrid> = null;
    if (beatgrid && phraseRows.length) {
      try { grid = readBeatgrid(db, trackId); } catch { /* Keep phrase beat positions when timing is unavailable. */ }
    }
    const phrases = phraseRows.map(phrase => ({ ...phrase, startMs: grid?.[Number(phrase.startBeat) - 1]?.ms ?? null }));
    const waveforms = db.prepare(`SELECT type,sample_count AS samples,samples_per_second AS sampleRate
      FROM waveforms WHERE track_id=? ORDER BY type`).all(trackId) as LightingFields[];
    return beatgrid || structure || assignment || waveforms.length
      ? { track, data: { beatgrid, structure, assignment, phrases, waveforms } } : null;
  } finally { db.close(); }
}

function catalogOscLinks(directory: string, path: string) {
  try {
    return readOscLibraryLinks(directory, path);
  } catch {
    return null;
  }
}

export async function handleLibraryCatalog(request: IncomingMessage, response: ServerResponse, path: string,
  sources: LyricsSources, oscDirectory: string) {
  response.setHeader('Cache-Control', 'no-store');
  if (request.method !== 'GET') {
    response.setHeader('Allow', 'GET');
    response.writeHead(405).end();
    return;
  }
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  try {
    const { searchParams } = new URL(request.url ?? '/', 'http://localhost');
    const detail = searchParams.get('detail');
    if (detail !== null) {
      const id = Number(searchParams.get('track'));
      if ((detail !== 'lyrics' && detail !== 'lighting') || !Number.isSafeInteger(id) || id < 1) {
        response.writeHead(400).end();
        return;
      }
      const result = readCatalogDetail(path, id, detail, detail === 'lyrics' ? await catalogLyrics(sources) : undefined);
      if (result && detail === 'lighting') {
        const oscLinks = catalogOscLinks(oscDirectory, path);
        const oscObservations = oscLinks ? oscLinks.get(id) ?? [] : null;
        const oscPlayback = oscObservations?.length
          ? await readOscLibraryPlayback(oscDirectory, oscObservations).catch(() => ({ status: 'unavailable' } as const))
          : undefined;
        const payload: CatalogDetailResponse = { ...result, oscObservations, oscPlayback };
        response.writeHead(200).end(JSON.stringify(payload));
      } else {
        response.writeHead(result ? 200 : 404).end(JSON.stringify(result));
      }
      return;
    }
    const lyrics = await catalogLyrics(sources);
    response.end(JSON.stringify(readLibraryCatalog(path, searchParams, lyrics, catalogOscLinks(oscDirectory, path))));
  } catch {
    response.writeHead(503).end(JSON.stringify({ error: 'Der lokale Library-Import ist nicht verfügbar.' }));
  }
}
