import type { IncomingMessage, ServerResponse } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { DEFAULT_PAGE_SIZE } from '@hfanieng/ui/pagination-state';
import { matchLrc, type TrackIdentity } from '../../domain/lrc-match';
import type { LrcLine } from '../../domain/lrc';
import { readLocalLrc } from '../local-lrc';
import { matchCachedLyrics } from '../lyrics-sqlite';

type ReadLyrics = (track: TrackIdentity) => { source: string; lines: readonly LrcLine[] } | null;
type LyricsSources = { cachePath: string; readDirectory: () => ReturnType<typeof readLocalLrc> };

const sortFields = {
  title: 't.title COLLATE NOCASE',
  artist: 't.artist COLLATE NOCASE',
  album: 't.album COLLATE NOCASE',
  durationMs: 't.duration_ms',
  bpm: 't.bpm_x100',
  key: 'key COLLATE NOCASE',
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
  durationMs: number | null;
  bpm: number | null;
  key: string | null;
  hasBeatgrid: number;
  hasPhrases: number;
  hasWaveform: number;
  lrclibId: number | null;
  hasLyrics: boolean;
  hasLighting: boolean;
}

export interface CatalogPage {
  tracks: CatalogTrack[];
  page: number;
  pageSize: number;
  filtered: number;
  total: number;
}

export function readLibraryCatalog(path: string, search: URLSearchParams, lyrics?: ReadLyrics): CatalogPage {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; BEGIN');
    db.function('catalog_contains', { deterministic: true }, (value, term) =>
      Number(typeof value === 'string' && typeof term === 'string' && value.toLowerCase().includes(term)));
    const sort = search.get('sort') ?? (search.get('album')?.trim() ? 'album' : 'title');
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
    const where = filters.length ? 'WHERE ' + filters.map(({ column }) => `catalog_contains(${column}, ?)`).join(' AND ') : '';
    const values = filters.map(({ value }) => value);
    const hasLinks = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='track_lyrics_links'").get();
    const source = 'FROM v_library_tracks t LEFT JOIN musical_keys k ON k.id=t.musical_key_id';
    const total = Number(db.prepare('SELECT count(*) AS count FROM v_library_tracks').get()?.count);
    const filtered = filters.length
      ? Number(db.prepare(`SELECT count(*) AS count ${source} ${where}`).get(...values)?.count)
      : total;
    const lastPage = Math.max(1, Math.ceil(filtered / DEFAULT_PAGE_SIZE));
    const page = Number.isSafeInteger(requestedPage) ? Math.min(lastPage, Math.max(1, requestedPage)) : 1;
    // The catalog projects presence flags and metadata only, without reading analysis blobs or audio paths.
    const records = db.prepare(`SELECT t.id, t.title, t.artist, t.album, t.duration_ms AS durationMs,
      t.bpm_x100 / 100.0 AS bpm, ${filterFields.key} AS key,
      EXISTS (SELECT 1 FROM beatgrids b WHERE b.track_id=t.id) AS hasBeatgrid,
      (SELECT s.phrase_count FROM song_structures s WHERE s.track_id=t.id) AS phraseCount,
      EXISTS (SELECT 1 FROM waveforms w WHERE w.track_id=t.id) AS hasWaveform,
      ${hasLinks ? '(SELECT l.lrclib_id FROM track_lyrics_links l WHERE l.track_id=t.id)' : 'NULL'} AS lrclibId
      ${source} ${where}
      ORDER BY ${order} ${direction} NULLS LAST${albumSequence}, t.id ASC LIMIT ? OFFSET ?`)
      .all(...values, DEFAULT_PAGE_SIZE, (page - 1) * DEFAULT_PAGE_SIZE) as unknown as
        (Omit<CatalogTrack, 'hasLyrics' | 'hasLighting' | 'hasPhrases'> & { phraseCount: number | null })[];
    const tracks = records.map(({ phraseCount, ...track }) => ({ ...track,
      hasPhrases: Number(phraseCount !== null && phraseCount > 0),
      hasLighting: Boolean(track.hasBeatgrid || phraseCount !== null || track.hasWaveform),
      hasLyrics: Boolean(lyrics?.({ ...track, duration: track.durationMs })),
    }));
    return { tracks, page, pageSize: DEFAULT_PAGE_SIZE, filtered, total };
  } finally { db.close(); }
}

export async function catalogLyrics({ cachePath, readDirectory }: LyricsSources): Promise<ReadLyrics> {
  const directory = await readDirectory();
  const files = directory.status === 'ready' ? directory.files.filter(file => file.status === 'ready') : [];
  return track => {
    if (!track.title || !track.artist || !track.duration) return null;
    const cached = matchCachedLyrics(cachePath, track);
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
      const data = lyrics?.({ ...track, duration: track.durationMs });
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
    const phrases = db.prepare(`SELECT kind,start_beat AS startBeat,end_beat_exclusive AS endBeatExclusive
      FROM phrases WHERE track_id=? ORDER BY position`).all(trackId) as LightingFields[];
    const waveforms = db.prepare(`SELECT type,sample_count AS samples,samples_per_second AS sampleRate
      FROM waveforms WHERE track_id=? ORDER BY type`).all(trackId) as LightingFields[];
    return beatgrid || structure || assignment || waveforms.length
      ? { track, data: { beatgrid, structure, assignment, phrases, waveforms } } : null;
  } finally { db.close(); }
}

export async function handleLibraryCatalog(request: IncomingMessage, response: ServerResponse, path: string,
  sources: LyricsSources) {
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
      response.writeHead(result ? 200 : 404).end(JSON.stringify(result));
      return;
    }
    response.end(JSON.stringify(readLibraryCatalog(path, searchParams, await catalogLyrics(sources))));
  } catch {
    response.writeHead(503).end(JSON.stringify({ error: 'Der lokale Library-Import ist nicht verfügbar.' }));
  }
}
