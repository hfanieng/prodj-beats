import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { compareBeats, compareSections, type BeatPoint } from '../domain/osc-comparison';
import { djayKeyLabel, normalizeMusicalKey } from '../domain/djay-key';
import { readPassages, type Interval } from './osc-passages';

type Span = Interval & {
  id: number; session_id: number; origin: string; match_status: string; library_track_id: number | null;
  artist: string | null; title: string | null; album: string | null; duration_ms: number | null;
  base_bpm: number | null; song_key: number | null;
};
type Candidate = {
  id: number; album: string | null; bpm_x100: number | null; duration_ms: number | null; musical_key: string | null;
};

function snapshot(directory: string) {
  const db = new DatabaseSync(join(directory, 'djay-osc-analysis.sqlite'), { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout=1000');
    return db.prepare(`SELECT p.id,p.started_ms,p.start_byte,p.ended_ms,p.end_byte,p.end_reason,
      t.session_id,t.origin,t.player,t.first_byte,t.first_elapsed_ms,t.observed_ms,t.match_status,
      t.library_track_id,t.artist,t.title,t.album,t.duration_ms,t.base_bpm,t.song_key,s.sender
      FROM playback p JOIN tracks t ON t.id=p.track_id JOIN sessions s ON s.id=t.session_id ORDER BY p.id`)
      .all() as unknown as Span[];
  } finally { db.close(); }
}

function candidates(db: DatabaseSync, s: Span) {
  if (!s.artist || !s.title || !s.duration_ms) return [];
  const rows = db.prepare(`SELECT id,album,bpm_x100,duration_ms,musical_key FROM v_library_tracks
    WHERE title=? AND artist=? ORDER BY id`).all(s.title, s.artist) as unknown as Candidate[];
  return rows.map(r => {
    const key = normalizeMusicalKey(r.musical_key ?? '');
    const oscKey = djayKeyLabel(s.song_key);
    const durationDeltaMs = r.duration_ms == null ? null : s.duration_ms! - r.duration_ms;
    const bpmDelta = s.base_bpm && r.bpm_x100 ? (Math.round(s.base_bpm * 100) - r.bpm_x100) / 100 : null;
    const sameAlbum = s.album && r.album ? s.album === r.album : null;
    return { id: r.id, durationDeltaMs, bpmDelta, sameAlbum,
      sameKey: key && oscKey ? oscKey === key.number + key.letter : null,
      eligible: durationDeltaMs != null && Math.abs(durationDeltaMs) <= 1000 && sameAlbum !== false && Math.abs(bpmDelta ?? 0) <= 0.1 };
  });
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
  const base = { passages: undefined, playback: span.id, session: span.session_id, deck: span.player,
    origin: span.origin, match: span.match_status, ending: span.end_reason };
  if (span.ended_ms == null) return { ...base, status: 'open' };
  if (!['stop', 'unload'].includes(span.end_reason)) return { ...base, status: 'interrupted' };
  const options = candidates(db, span);
  const eligible = options.filter(r => r.eligible);
  const details = { ...base, candidates: options };
  if (span.match_status !== 'candidate' || eligible.length !== 1 || eligible[0].id !== span.library_track_id) {
    return { ...details, status: 'unverified' };
  }
  try {
    const ref = reference(db, span.library_track_id);
    if (!ref) return { ...details, status: 'no-grid' };
    const passages = (await readPassages(path, span)).map(p => ({
      startMs: Math.round(p.start), endMs: Math.round(p.end), oscBeats: p.beats.length,
      interpolated: p.phaseSamples, beats: compareBeats(p.beats, ref.grid), phrases: compareSections(p, ref.phrases)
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
