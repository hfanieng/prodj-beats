import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { compareBeats, compareSections, type BeatPoint } from '../domain/osc-comparison';
import { libraryOptions } from './library/osc-options';
import { identifyTrack, type RecordedTrack } from '../domain/osc-identification';
import { readPassages, type Interval } from './osc-passages';

type Track = RecordedTrack & { track: number; session_id: number; player: number };
type Span = Interval & Track & { id: number };
const metadata = `t.id AS track,t.session_id,t.origin,t.player,t.match_status,t.library_track_id,
  t.artist,t.title,t.album,t.duration_ms,t.base_bpm,t.song_key`;

function historySource(db: DatabaseSync) {
  return db.prepare("SELECT 1 FROM sqlite_schema WHERE type='view' AND name='v_track_metadata'").get()
    ? { table: 'v_track_metadata', columns: metadata + `,t.artist_source,t.album_source,t.effective_artist,t.effective_album,
        t.supplement_song_key,t.supplement_candidates,t.supplement_library_id` }
    : { table: 'tracks', columns: metadata };
}

function snapshot(directory: string) {
  const db = new DatabaseSync(join(directory, 'djay-osc-analysis.sqlite'), { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout=1000');
    const { table, columns } = historySource(db);
    return db.prepare(`SELECT p.id,p.started_ms,p.start_byte,p.ended_ms,p.end_byte,p.end_reason,
      ${columns},t.first_byte,t.first_elapsed_ms,t.observed_ms,s.sender
      FROM playback p JOIN ${table} t ON t.id=p.track_id JOIN sessions s ON s.id=t.session_id ORDER BY p.id`)
      .all() as unknown as Span[];
  } finally { db.close(); }
}

function assess(db: DatabaseSync, s: Track) {
  const rows = s.title ? libraryOptions(db, s.title, s.artist) : [];
  return { track: s.track, session: s.session_id, deck: s.player, origin: s.origin, match: s.match_status,
    ...identifyTrack(s, rows) };
}

// Include loads without a play event. The history remains the unchanged record of capture.
export function inspectMatches(directory: string, library = join(directory, 'library.sqlite')) {
  const history = new DatabaseSync(join(directory, 'djay-osc-analysis.sqlite'), { readOnly: true });
  let tracks: Track[];
  try {
    history.exec('PRAGMA busy_timeout=1000');
    const { table, columns } = historySource(history);
    tracks = history.prepare(`SELECT ${columns} FROM ${table} t ORDER BY t.id`).all() as unknown as Track[];
  } finally { history.close(); }
  const db = new DatabaseSync(library, { readOnly: true });
  try { return tracks.map(t => assess(db, t)); } finally { db.close(); }
}

export function reference(db: DatabaseSync, id: number) {
  const row = db.prepare('SELECT encoding,data,beat_count FROM beatgrids WHERE track_id=?').get(id);
  if (!row) return null;
  if (row.encoding !== 'PQTZ-BE-8' || !(row.data instanceof Uint8Array) ||
      row.data.length !== Number(row.beat_count) * 8 || !row.data.length) throw new Error('Invalid grid');
  const data = Buffer.from(row.data);
  const grid: BeatPoint[] = [];
  for (let i = 0; i < data.length; i += 8) {
    const barBeat = data.readUInt16BE(i), ms = data.readUInt32BE(i + 4);
    if (barBeat < 1 || barBeat > 4 || !data.readUInt16BE(i + 2) || ms <= (grid.at(-1)?.ms ?? -1)) {
      throw new Error('Invalid beat');
    }
    grid.push({ ms, barBeat });
  }
  const rows = db.prepare(`SELECT kind,start_beat,end_beat_exclusive FROM phrases
    WHERE track_id=? ORDER BY position`).all(id);
  const phrases = rows.flatMap(r => {
    const start = grid[Number(r.start_beat) - 1]?.ms;
    const end = grid[Number(r.end_beat_exclusive) - 1]?.ms;
    return end > start ? [{ start, end, kind: String(r.kind) }] : [];
  });
  return { grid, phrases, omittedPhrases: rows.length - phrases.length };
}

async function analyze(db: DatabaseSync, path: string, span: Span) {
  const details = { passages: undefined, playback: span.id, ending: span.end_reason, ...assess(db, span) };
  if (span.ended_ms == null) return { ...details, status: 'open' };
  if (!['stop', 'unload'].includes(span.end_reason)) return { ...details, status: 'interrupted' };
  if (details.selectedId == null) return { ...details, status: 'unverified' };
  try {
    const ref = reference(db, details.selectedId);
    if (!ref) return { ...details, status: 'no-grid' };
    const passages = (await readPassages(path, span)).map(p => ({
      startMs: Math.round(p.start), endMs: Math.round(p.end), oscBeats: p.beats.length,
      interpolated: p.phaseSamples, beats: compareBeats(p.beats, ref.grid), phrases: compareSections(p, ref.phrases, details.grade === 'strict')
    }));
    return { ...details, status: passages.length ? 'analyzed' : 'no-samples', omittedPhrases: ref.omittedPhrases, passages };
  } catch {
    // Never echo parse errors containing private packet contents.
    return { ...details, status: 'invalid-input' };
  }
}

export async function compareHistory(directory: string, library = join(directory, 'library.sqlite')) {
  const spans = snapshot(directory); // Release the recorder database before any NDJSON reads.
  const db = new DatabaseSync(library, { readOnly: true });
  try {
    const results = [];
    for (const span of spans) results.push(await analyze(db, join(directory, 'djay-osc.ndjson'), span));
    return results;
  } finally { db.close(); }
}
