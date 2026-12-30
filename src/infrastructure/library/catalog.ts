import type { IncomingMessage, ServerResponse } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { DEFAULT_PAGE_SIZE } from '@hfanieng/ui/pagination-state';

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
}

export interface CatalogPage {
  tracks: CatalogTrack[];
  page: number;
  pageSize: number;
  filtered: number;
  total: number;
}

export function readLibraryCatalog(path: string, search: URLSearchParams): CatalogPage {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; BEGIN');
    db.function('catalog_contains', { deterministic: true }, (value, term) =>
      Number(typeof value === 'string' && typeof term === 'string' && value.toLowerCase().includes(term)));
    const sort = search.get('sort') ?? 'title';
    const order = Object.hasOwn(sortFields, sort) ? sortFields[sort as keyof typeof sortFields] : sortFields.title;
    const direction = search.get('direction') === 'desc' ? 'DESC' : 'ASC';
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
    const tracks = db.prepare(`SELECT t.title, t.artist, t.album, t.duration_ms AS durationMs,
      t.bpm_x100 / 100.0 AS bpm, ${filterFields.key} AS key,
      EXISTS (SELECT 1 FROM beatgrids b WHERE b.track_id=t.id) AS hasBeatgrid,
      EXISTS (SELECT 1 FROM song_structures s WHERE s.track_id=t.id AND s.phrase_count>0) AS hasPhrases,
      EXISTS (SELECT 1 FROM waveforms w WHERE w.track_id=t.id) AS hasWaveform,
      ${hasLinks ? '(SELECT l.lrclib_id FROM track_lyrics_links l WHERE l.track_id=t.id)' : 'NULL'} AS lrclibId
      ${source} ${where}
      ORDER BY ${order} ${direction} NULLS LAST, t.id ASC LIMIT ? OFFSET ?`)
      .all(...values, DEFAULT_PAGE_SIZE, (page - 1) * DEFAULT_PAGE_SIZE) as unknown as CatalogTrack[];
    return { tracks, page, pageSize: DEFAULT_PAGE_SIZE, filtered, total };
  } finally { db.close(); }
}

export function handleLibraryCatalog(request: IncomingMessage, response: ServerResponse, path: string) {
  response.setHeader('Cache-Control', 'no-store');
  if (request.method !== 'GET') {
    response.setHeader('Allow', 'GET');
    response.writeHead(405).end();
    return;
  }
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  try {
    const { searchParams } = new URL(request.url ?? '/', 'http://localhost');
    response.end(JSON.stringify(readLibraryCatalog(path, searchParams)));
  } catch {
    response.writeHead(503).end(JSON.stringify({ error: 'Der lokale Library-Import ist nicht verfügbar.' }));
  }
}
