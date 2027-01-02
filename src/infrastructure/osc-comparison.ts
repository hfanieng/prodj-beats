import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { checkCandidateGrid, compareBeats, compareSections } from '../domain/osc-comparison';
import { readBeatgrid } from './library/beatgrid';
import { libraryOptions } from './library/osc-options';
import { identifyTrack, matchRecordedLibraryTrack, tempoCandidate, type RecordedTrack } from '../domain/osc-identification';
import { djayKeyLabel } from '../domain/djay-key';
import { OSC_SAMPLE_GAP_MS, readPlayback, type Interval } from './osc-passages';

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

function snapshot(directory: string, observationIds?: readonly number[]) {
  const db = new DatabaseSync(join(directory, 'djay-osc-analysis.sqlite'), { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout=1000');
    const { table, columns } = historySource(db);
    const filter = observationIds
      ? "WHERE t.id IN (SELECT value FROM json_each(?)) AND p.end_reason IN ('stop','unload') AND p.ended_ms IS NOT NULL"
      : '';
    return db.prepare(`SELECT p.id,p.started_ms,p.start_byte,p.ended_ms,p.end_byte,p.end_reason,
      ${columns},t.first_byte,t.first_elapsed_ms,t.observed_ms,s.sender
      FROM playback p JOIN ${table} t ON t.id=p.track_id JOIN sessions s ON s.id=t.session_id ${filter} ORDER BY p.id`)
      .all(...(observationIds ? [JSON.stringify(observationIds)] : [])) as unknown as Span[];
  } finally { db.close(); }
}

function options(db: DatabaseSync, s: Track) {
  // A reimport can change title capitalization. Recheck all variants for stored supplements.
  return s.title ? libraryOptions(db, s.title, s.artist, s.supplement_library_id == null ? 'BINARY' : 'NOCASE') : [];
}

function assess(s: Track, rows: ReturnType<typeof options>) {
  return { track: s.track, session: s.session_id, deck: s.player, origin: s.origin, match: s.match_status,
    ...identifyTrack(s, rows) };
}

// Include loads without a play event. The history remains the unchanged record of capture.
export function inspectMatches(directory: string, library = join(directory, 'library.sqlite'),
  mode: 'diagnosis' | 'library' = 'diagnosis') {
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
    return tracks.map(track => {
      const match = assess(track, options(db, track));
      const selectedId = mode === 'library' ? matchRecordedLibraryTrack(track, match) : null;
      if (selectedId === null) return match;
      const grade = match.candidates.find(candidate => candidate.id === selectedId)?.eligible
        ? 'metadata-match' as const : 'tempo-match' as const;
      return { ...match, selectedId, grade };
    });
  } finally { db.close(); }
}

type OscObservation = {
  observationId: number;
  sessionId: number;
  deck: number;
};

export type OscLibraryObservation = OscObservation & (
  { grade: 'strict' | 'supplemented' | 'metadata-match' | 'tempo-match'; playbackId?: never } |
  { grade: 'manual'; playbackId: number }
);

function readManualOscLinks(directory: string, library: string) {
  const history = new DatabaseSync(join(directory, 'djay-osc-analysis.sqlite'), { readOnly: true });
  try {
    history.exec('PRAGMA busy_timeout=1000');
    if (!history.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='manual_playback_links'").get()) return [];
    const records = history.prepare(`SELECT t.id AS observationId, t.session_id AS sessionId,
      t.player AS deck, p.id AS playbackId, m.library_track_id AS libraryId,
      m.source_track_id AS sourceTrackId
      FROM manual_playback_links m JOIN playback p ON p.id=m.playback_id AND p.track_id=m.observation_id
      JOIN tracks t ON t.id=p.track_id
      WHERE t.origin='osc' AND p.ended_ms IS NOT NULL AND p.end_reason IN ('stop','unload')
      ORDER BY p.id`).all() as unknown as (OscObservation & {
        playbackId: number; libraryId: number; sourceTrackId: string;
      })[];
    const db = new DatabaseSync(library, { readOnly: true });
    try {
      db.exec('PRAGMA busy_timeout=1000');
      const active = db.prepare('SELECT 1 FROM v_library_tracks WHERE id=? AND source_track_id=?');
      return records.filter(record => active.get(record.libraryId, record.sourceTrackId));
    } finally { db.close(); }
  } finally { history.close(); }
}

export function readOscLibraryLinks(directory: string, library = join(directory, 'library.sqlite')) {
  const links = new Map<number, OscLibraryObservation[]>();
  if (!existsSync(join(directory, 'djay-osc-analysis.sqlite'))) return links;
  for (const match of inspectMatches(directory, library, 'library')) {
    const { selectedId, origin, grade, track, session, deck } = match;
    if (selectedId == null || origin !== 'osc' ||
        (grade !== 'strict' && grade !== 'supplemented' && grade !== 'metadata-match' && grade !== 'tempo-match')) continue;
    const observations = links.get(selectedId) ?? [];
    observations.push({ observationId: track, sessionId: session, deck, grade });
    links.set(selectedId, observations);
  }
  for (const { libraryId, sourceTrackId: _, ...record } of readManualOscLinks(directory, library)) {
    const observations = links.get(libraryId) ?? [];
    observations.push({ ...record, grade: 'manual' });
    links.set(libraryId, observations);
  }
  return links;
}

export type OscLibraryPlayback = {
  status: 'ready';
  playbackId: number;
  observationId: number;
  sessionId: number;
  deck: number;
  startedAtMs: number;
  endedAtMs: number;
  bpm: number | null;
  key: string | null;
  coverage: 'complete' | 'partial' | 'unknown';
  passages: {
    startMs: number;
    endMs: number;
    beatCount: number;
    sections: { timeMs: number; kind: string | null; trackBeat: number }[];
  }[];
} | { status: 'metadata-only' | 'unavailable' };

export async function readOscLibraryPlayback(directory: string,
  observations: readonly OscLibraryObservation[]): Promise<OscLibraryPlayback> {
  if (!observations.length) return { status: 'metadata-only' };
  const links = new Map(observations.filter(observation => observation.grade !== 'manual')
    .map(observation => [observation.observationId, observation]));
  const manual = new Map(observations.filter(observation => observation.grade === 'manual')
    .map(observation => [observation.playbackId, observation]));
  const spans = snapshot(directory, [...new Set(observations.map(observation => observation.observationId))])
    .sort((a, b) => b.started_ms - a.started_ms || b.id - a.id);
  let latest: Extract<OscLibraryPlayback, { status: 'ready' }> | undefined;
  for (const span of spans) {
    const observation = manual.get(span.id) ?? links.get(span.track);
    if (span.origin !== 'osc' || observation?.observationId !== span.track ||
        observation.sessionId !== span.session_id || observation.deck !== span.player) continue;
    try {
      const input = await readPlayback(join(directory, 'djay-osc.ndjson'), span);
      if (input.conflict) continue;
      if ((observation.grade === 'metadata-match' || observation.grade === 'tempo-match') &&
        (input.originalBpm == null || span.base_bpm == null ||
        Math.round(input.originalBpm * 100) !== Math.round(span.base_bpm * 100))) continue;
      if (observation.grade === 'tempo-match' && (input.originalKey == null || input.originalKey !== span.song_key)) continue;
      const duration = span.duration_ms;
      const [range] = input.passages;
      const complete = duration != null && duration > 0 && input.passages.length === 1 &&
        input.observedStartMs != null && input.observedStartMs <= OSC_SAMPLE_GAP_MS && input.observedEndMs != null &&
        Math.abs(input.observedEndMs - duration) <= OSC_SAMPLE_GAP_MS;
      if (observation.grade === 'manual' && !complete) continue;
      const playback: Extract<OscLibraryPlayback, { status: 'ready' }> = {
        status: 'ready', playbackId: span.id, observationId: span.track, sessionId: span.session_id, deck: span.player,
        startedAtMs: span.started_ms, endedAtMs: span.ended_ms,
        bpm: input.originalBpm, key: djayKeyLabel(input.originalKey),
        coverage: complete ? 'complete' : range && duration ? 'partial' : 'unknown',
        passages: input.passages.map(p => ({
          startMs: Math.round(p.start), endMs: Math.round(p.end), beatCount: p.beats.length,
          sections: p.sections.map(s => ({ timeMs: Math.round(s.ms), kind: s.kind, trackBeat: s.trackBeat })),
        })),
      };
      if (complete) return playback;
      latest ??= playback;
    } catch {
      // Try the previous completed playback without exposing packet contents.
    }
  }
  return latest ?? { status: spans.length ? 'unavailable' : 'metadata-only' };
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
