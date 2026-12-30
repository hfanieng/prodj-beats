import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { checkCandidateGrid, compareBeats, compareSections } from '../domain/osc-comparison';
import { readBeatgrid } from './library/beatgrid';
import { libraryOptions } from './library/osc-options';
import { identifyTrack, tempoCandidate, type RecordedTrack } from '../domain/osc-identification';
import { readPlayback, type Interval } from './osc-passages';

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

function options(db: DatabaseSync, s: Track) {
  return s.title ? libraryOptions(db, s.title, s.artist) : [];
}

function assess(s: Track, rows: ReturnType<typeof options>) {
  return { track: s.track, session: s.session_id, deck: s.player, origin: s.origin, match: s.match_status,
    ...identifyTrack(s, rows) };
}

// Include loads without a play event. The history remains the unchanged record of capture.
export function inspectMatches(directory: string, library = join(directory, 'library.sqlite')) {
  const history = new DatabaseSync(join(directory, 'djay-osc-analysis.sqlite'), { readOnly: true });
  let tracks: Track[];
  try {
    history.exec('PRAGMA busy_timeout=1000; BEGIN');
    const { table, columns } = historySource(history);
    tracks = history.prepare(`SELECT ${columns} FROM ${table} t ORDER BY t.id`).all() as unknown as Track[];
  } finally { history.close(); }
  const db = new DatabaseSync(library, { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout=1000; BEGIN');
    return tracks.map(t => assess(t, options(db, t)));
  } finally { db.close(); }
}

export type OscLibraryObservation = {
  observationId: number;
  sessionId: number;
  deck: number;
  grade: 'strict' | 'supplemented';
};

export function readOscLibraryLinks(directory: string, library = join(directory, 'library.sqlite')) {
  const links = new Map<number, OscLibraryObservation[]>();
  if (!existsSync(join(directory, 'djay-osc-analysis.sqlite'))) return links;
  for (const match of inspectMatches(directory, library)) {
    const { selectedId, origin, grade, track, session, deck } = match;
    if (selectedId == null || origin !== 'osc' || (grade !== 'strict' && grade !== 'supplemented')) continue;
    const observations = links.get(selectedId) ?? [];
    observations.push({ observationId: track, sessionId: session, deck, grade });
    links.set(selectedId, observations);
  }
  return links;
}

export function reference(db: DatabaseSync, id: number) {
  const grid = readBeatgrid(db, id);
  if (!grid) return null;
  const rows = db.prepare(`SELECT kind,start_beat,end_beat_exclusive FROM phrases
    WHERE track_id=? ORDER BY position`).all(id);
  const phrases = rows.flatMap(r => {
    const start = grid[Number(r.start_beat) - 1]?.ms;
    const end = grid[Number(r.end_beat_exclusive) - 1]?.ms;
    return end > start ? [{ start, end, kind: String(r.kind) }] : [];
  });
  return { grid, phrases, omittedPhrases: rows.length - phrases.length };
}

async function checkTempo(db: DatabaseSync, path: string, span: Span, candidate: NonNullable<ReturnType<typeof tempoCandidate>>) {
  const { confirms, ...tempo } = candidate;
  const input = await readPlayback(path, span);
  if (input.conflict || !confirms(input.originalBpm, input.originalKey)) {
    return { ...tempo, passed: false, reason: 'song-evidence', checks: [] };
  }
  const grid = readBeatgrid(db, tempo.id);
  if (!grid) return { ...tempo, passed: false, reason: 'no-grid', checks: [] };
  const checks = input.passages.map(p => checkCandidateGrid(p.beats, grid));
  const usable = checks.filter(c => c.status !== 'too-short');
  const alignments = new Set(usable.map(c => 'ratio' in c ? [c.ratio, c.barOffsetBeats].join('/') : null));
  const passed = alignments.size === 1 && usable.every(c => c.passed);
  return { ...tempo, passed, reason: passed ? 'consistent' : 'grid-evidence', checks };
}

async function analyze(db: DatabaseSync, path: string, span: Span) {
  const rows = options(db, span);
  const details = { passages: undefined, tempoCheck: undefined, playback: span.id, ending: span.end_reason, ...assess(span, rows) };
  if (span.ended_ms == null) return { ...details, status: 'open' };
  if (!['stop', 'unload'].includes(span.end_reason)) return { ...details, status: 'interrupted' };
  try {
    if (details.selectedId == null) {
      const candidate = tempoCandidate(span, rows);
      const tempoCheck = candidate ? await checkTempo(db, path, span, candidate) : undefined;
      if (tempoCheck?.passed) return { ...details, status: 'grid-verified', tempoCheck,
        metadataGrade: details.grade, grade: 'grid-verified' as const, selectedId: tempoCheck.id };
      return { ...details, status: 'unverified', tempoCheck };
    }
    const ref = reference(db, details.selectedId);
    if (!ref) return { ...details, status: 'no-grid' };
    const passages = (await readPlayback(path, span)).passages.map(p => ({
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
