import { closeSync, existsSync, lstatSync, openSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { libraryOptions } from '../src/infrastructure/library/osc-options.ts';
import { supplementMetadata } from '../src/domain/osc-identification.ts';
import { crossingTime } from '../src/domain/osc-comparison.ts';
import { OSC_SAMPLE_GAP_MS } from '../src/infrastructure/osc-passages.ts';

const schema = `
  CREATE TABLE sessions (
    id INTEGER PRIMARY KEY, sender TEXT NOT NULL, started_ms INTEGER NOT NULL,
    first_byte INTEGER NOT NULL, closed_ms INTEGER, close_reason TEXT
  ) STRICT;
  CREATE TABLE tracks (
    id INTEGER PRIMARY KEY, session_id INTEGER NOT NULL REFERENCES sessions,
    player INTEGER NOT NULL CHECK(player BETWEEN 1 AND 4), origin TEXT NOT NULL,
    observed_ms INTEGER NOT NULL, loaded_ms INTEGER, first_byte INTEGER NOT NULL,
    first_elapsed_ms REAL NOT NULL, artist TEXT, title TEXT, album TEXT, duration_ms INTEGER,
    base_bpm REAL, song_key INTEGER, playback_key INTEGER, live_bpm REAL,
    library_track_id INTEGER, match_status TEXT NOT NULL,
    ended_ms INTEGER, end_byte INTEGER, end_reason TEXT
  ) STRICT;
  CREATE INDEX tracks_by_deck ON tracks(session_id,player,first_byte);
  CREATE TABLE playback (
    id INTEGER PRIMARY KEY, track_id INTEGER NOT NULL REFERENCES tracks,
    started_ms INTEGER NOT NULL, start_byte INTEGER NOT NULL, start_position_ms INTEGER,
    ended_ms INTEGER, end_byte INTEGER, end_position_ms INTEGER, end_reason TEXT
  ) STRICT;
  CREATE INDEX playback_by_track ON playback(track_id);
  PRAGMA user_version=1;
`;

function openPrivate(directory) {
  const path = join(directory, 'djay-osc-analysis.sqlite');
  if (!lstatSync(directory).isDirectory()) throw new Error('Invalid history directory');
  if (!existsSync(path)) closeSync(openSync(path, 'wx', 0o600));
  const file = lstatSync(path);
  if (!file.isFile() || file.nlink !== 1 || (file.mode & 0o077)) throw new Error('Unsafe history file');
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA busy_timeout=0; PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF');
    const version = db.prepare('PRAGMA user_version').get().user_version;
    if (!version && !db.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get()) {
      db.exec('BEGIN;' + schema + 'COMMIT');
    } else if (![1, 2, 3, 4].includes(version) || !db.prepare("SELECT 1 FROM sqlite_schema WHERE name='playback'").get()) {
      throw new Error('Unknown history database');
    }
    // Keep legacy intervals intact. Their start signal cannot be verified retrospectively.
    if (version < 2) db.exec(`BEGIN;
      ALTER TABLE playback ADD COLUMN start_origin TEXT NOT NULL DEFAULT 'legacy'
        CHECK(start_origin IN ('legacy','osc','motion','continuation'));
      PRAGMA user_version=2;
      COMMIT;`);
    if (version < 3) db.exec(`BEGIN;
      ALTER TABLE tracks ADD COLUMN artist_origin TEXT CHECK(artist_origin IN ('osc','cache'));
      ALTER TABLE tracks ADD COLUMN album_origin TEXT CHECK(album_origin IN ('osc','cache'));
      CREATE TABLE track_supplements (
        track_id INTEGER PRIMARY KEY REFERENCES tracks ON DELETE CASCADE,
        artist TEXT, album TEXT, evidence_song_key INTEGER, candidate_count INTEGER NOT NULL CHECK(candidate_count>0),
        library_track_id INTEGER,
        CHECK(artist IS NOT NULL OR album IS NOT NULL),
        CHECK((candidate_count=1)=(library_track_id IS NOT NULL))
      ) STRICT;
      CREATE VIEW v_track_metadata AS SELECT t.*,
        coalesce(t.artist,s.artist) AS effective_artist, coalesce(t.album,s.album) AS effective_album,
        CASE WHEN t.artist IS NOT NULL THEN t.artist_origin WHEN s.artist IS NOT NULL THEN 'library' END AS artist_source,
        CASE WHEN t.album IS NOT NULL THEN t.album_origin WHEN s.album IS NOT NULL THEN 'library' END AS album_source,
        s.evidence_song_key AS supplement_song_key, s.candidate_count AS supplement_candidates, s.library_track_id AS supplement_library_id
        FROM tracks t LEFT JOIN track_supplements s ON s.track_id=t.id;
      PRAGMA user_version=3;
      COMMIT;`);
    if (version < 4) db.exec(`BEGIN;
      CREATE TABLE track_events (
        id INTEGER PRIMARY KEY,
        track_id INTEGER NOT NULL REFERENCES tracks,
        playback_id INTEGER REFERENCES playback ON DELETE CASCADE,
        received_ms INTEGER NOT NULL,
        position_ms REAL,
        kind TEXT NOT NULL CHECK(kind IN ('load','start','stop','unload','replacement',
          'beat','section','seek','gap','position-start','position-end')),
        bar INTEGER CHECK(bar>=1),
        beat_in_bar INTEGER CHECK(beat_in_bar BETWEEN 1 AND 4),
        value TEXT
      ) STRICT;
      CREATE INDEX track_events_by_track ON track_events(track_id,id);
      CREATE INDEX track_events_by_playback ON track_events(playback_id,id);
      PRAGMA user_version=4;
      COMMIT;`);
    return db;
  } catch (error) { db.close(); throw error; }
}

const label = v => typeof v === 'string' && v.trim() && v !== '[redacted]' ? v.trim() : null;
const key = v => Number.isInteger(v) && v >= 0 && v <= 23 ? v : null;
const positive = v => Number.isFinite(v) && v > 0 ? v : null;
const positionMs = u => Number.isFinite(u.time) && u.time >= 0 ? u.time * 1000 : null;

// Metadata candidates are evidence for later analysis, never authorization to drive lighting.
function candidate(library, track) {
  const { title, artist, duration, album, bpm } = track;
  if (!title || !artist || !duration) return [null, 'incomplete'];
  if (!library) return [null, 'unavailable'];
  try {
    let rows = library.prepare(`SELECT id,album,bpm_x100 FROM v_library_tracks
      WHERE title=? AND artist=? AND duration_ms BETWEEN ? AND ?`)
      .all(title, artist, duration - 1000, duration + 1000);
    if (!rows.length) return [null, 'unmatched'];
    if (album) rows = rows.filter(r => !r.album || r.album === album);
    if (bpm) rows = rows.filter(r => !r.bpm_x100 || Math.abs(r.bpm_x100 - Math.round(bpm * 100)) <= 10);
    if (!rows.length) return [null, 'conflict'];
    return rows.length === 1 ? [rows[0].id, 'candidate'] : [null, 'ambiguous'];
  } catch { return [null, 'unavailable']; }
}

// Keep library suggestions out of the observed deck, its cache and its match status.
function lookupSupplement(library, t, songKey) {
  if (!library || !t.title || !t.duration || !t.bpm || (t.artist && t.album)) return null;
  try {
    const rows = libraryOptions(library, t.title, t.artist ?? null);
    return supplementMetadata({ title: t.title, artist: t.artist ?? null, album: t.album ?? null,
      duration_ms: t.duration, base_bpm: t.bpm, song_key: songKey }, rows);
  } catch { return null; }
}

// djay may omit playing=1 for decks already running when the recorder joins.
// Keep immutable samples so a failed SQLite batch can retry the same evidence.
function startupMotion(t, u, ms, elapsed, offset) {
  if (t.span || t.playing !== undefined || elapsed > 5000 || t.motion === null) return;
  if (!Object.hasOwn(u, 'time')) return;
  if (!Number.isFinite(u.time) || u.time < 0 || !Number.isInteger(u.bar) || u.bar < 1 ||
      !Number.isInteger(u.beat) || u.beat < 1 || u.beat > 4) {
    t.motion = undefined;
    return;
  }
  const sample = { ms, elapsed, offset, position: t.position, index: (u.bar - 1) * 4 + u.beat };
  const motion = t.motion;
  if (!motion) {
    t.motion = { first: sample, last: sample, steps: 0 };
    return;
  }
  const { first, last, steps } = motion;
  const dt = elapsed - last.elapsed;
  const advance = sample.position - last.position;
  const beatStep = sample.index - last.index;
  if (dt <= 0 || dt > 250 || advance <= 0 || advance > Math.max(100, 2 * dt) ||
      beatStep < 0 || beatStep > 1) {
    // A stationary cue, backwards movement or a seek cannot establish a restart.
    t.motion = null;
    return;
  }
  t.motion = { first, last: sample, steps: steps + 1 };
  const duration = elapsed - first.elapsed;
  const distance = sample.position - first.position;
  if (steps + 1 >= 5 && duration >= 400 && sample.index - first.index >= 2 &&
      distance >= duration * 0.5 && distance <= duration * 2) return first;
}

/** One continuous sender per session. Offsets point into the existing redacted NDJSON. */
function connectHistory(directory, libraryPath, captureInitially) {
  const db = openPrivate(directory);
  let library, session, sender;
  try { if (existsSync(libraryPath)) library = new DatabaseSync(libraryPath, { readOnly: true }); }
  catch { /* The recorder also works without a library. */ }
  let decks = new Map();
  let recording = { enabled: captureInitially, sinceId: null, startedAt: null, stoppedAt: null };
  let preview = [];
  const insertEvent = db.prepare(`INSERT INTO track_events
    (track_id, playback_id, received_ms, position_ms, kind, bar, beat_in_bar, value)
    VALUES (?,?,?,?,?,?,?,?)`);
  const savedSupplement = db.prepare(`SELECT player AS deck, title,
    CASE WHEN artist_source='library' THEN effective_artist END AS artist,
    CASE WHEN album_source='library' THEN effective_album END AS album
    FROM v_track_metadata
    WHERE id=? AND supplement_candidates=1 AND supplement_library_id IS NOT NULL
      AND (artist_source='library' OR album_source='library')`);

  function event(t, kind, ms, position = null, value = null, bar = null, beat = null) {
    const playbackId = t.span ?? null;
    if (recording.enabled) {
      insertEvent.run(t.id, playbackId, ms, position, kind, bar, beat, value);
    } else {
      preview = [...preview.slice(-19), {
        trackId: t.id, playbackId, receivedMs: ms, positionMs: position, kind, bar, beatInBar: beat, value,
        deck: t.player, title: t.title ?? null
      }];
    }
  }

  function endCapture(t, ms, reason) {
    const last = t.capturePosition;
    if (last) event(t, 'position-end', last.ms, last.position);
    event(t, 'stop', ms, last?.position ?? null, reason);
    t.capturePosition = t.captureBeat = undefined;
  }

  function changeCapture(enabled, ms) {
    if (recording.enabled === enabled) return;
    preview = [];
    if (enabled) {
      const { id } = db.prepare('SELECT coalesce(max(id),0) AS id FROM track_events').get();
      recording = { enabled, sinceId: id, startedAt: ms, stoppedAt: null };
      for (const t of decks.values()) {
        if (!t.span) continue;
        // The first saved sample must belong to this recording, not its preview.
        t.capturePosition = t.captureBeat = undefined;
        event(t, 'start', ms, null, 'capture-start');
        if (t.section) event(t, 'section', ms, null, t.section);
      }
    } else {
      for (const t of decks.values()) if (t.span) endCapture(t, ms, 'capture-stop');
      recording = { ...recording, enabled, stoppedAt: ms };
    }
  }

  function captureStatus() {
    const rows = recording.sinceId == null ? [] : db.prepare(`SELECT
      e.playback_id AS id, t.player AS deck, t.title, t.artist, t.album,
      t.library_track_id AS libraryCandidateId, t.duration_ms AS durationMs,
      count(*) FILTER (WHERE e.kind='beat') AS beats,
      count(*) FILTER (WHERE e.kind='section' AND e.value IS NOT NULL) AS sections,
      count(*) FILTER (WHERE e.kind IN ('seek','gap')) AS interruptions,
      min(e.position_ms) FILTER (WHERE e.kind='position-start') AS startMs,
      max(e.position_ms) FILTER (WHERE e.kind='position-end') AS endMs,
      max(e.position_ms) AS reachedMs,
      max(e.value) FILTER (WHERE e.kind='stop') AS stopReason,
      max(e.value='capture-start') FILTER (WHERE e.kind='start') AS startedDuringPlayback
      FROM track_events e JOIN tracks t ON t.id=e.track_id
      WHERE e.id>? AND e.playback_id IS NOT NULL
      GROUP BY e.playback_id ORDER BY max(e.id) DESC LIMIT 20`).all(recording.sinceId);
    return {
      enabled: recording.enabled, startedAt: recording.startedAt, stoppedAt: recording.stoppedAt,
      preview: preview.slice().reverse(),
      supplements: [...decks.values()].flatMap(t => {
        if (!t.id || !t.hasSupplement) return [];
        const row = savedSupplement.get(t.id);
        return row ? [row] : [];
      }),
      playbacks: rows.map(({ stopReason, startedDuringPlayback, ...row }) => {
        const complete = !startedDuringPlayback && (stopReason === 'stop' || stopReason === 'unload') &&
          row.beats > 0 && row.interruptions === 0 && row.startMs != null && row.startMs <= OSC_SAMPLE_GAP_MS &&
          row.durationMs > 0 && row.endMs != null && Math.abs(row.durationMs - row.endMs) <= OSC_SAMPLE_GAP_MS;
        const coverage = !stopReason ? 'recording' : complete ? 'complete'
          : row.startMs != null && row.durationMs > 0 ? 'partial' : 'unknown';
        return { ...row, coverage };
      })
    };
  }

  function capture(t, u, ms, elapsed) {
    const position = positionMs(u);
    const phase = Number.isFinite(u.phase) && u.phase >= 0 && u.phase < 1 ? u.phase : undefined;
    const previous = t.capturePosition;
    const lastBeat = t.captureBeat;
    const { bar, beat } = u;
    const hasBeat = Number.isInteger(bar) && bar >= 1 && Number.isInteger(beat) && beat >= 1 && beat <= 4;
    const index = hasBeat ? (bar - 1) * 4 + beat : null;
    const dt = previous ? elapsed - previous.elapsed : 0;
    const advance = previous && position !== null ? position - previous.position : 0;
    const jumped = previous && position !== null &&
      (advance < -20 || advance > Math.max(OSC_SAMPLE_GAP_MS, 2 * dt));
    const missing = previous && position !== null && dt > OSC_SAMPLE_GAP_MS;
    const beatGap = index !== null && lastBeat && (index < lastBeat.index || index > lastBeat.index + 1);
    if (jumped || missing || beatGap) {
      if (previous) event(t, 'position-end', previous.ms, previous.position);
      event(t, jumped || (beatGap && index < lastBeat.index) ? 'seek' : 'gap', ms, position);
      t.capturePosition = t.captureBeat = undefined;
    }

    if (position !== null) {
      if (!t.capturePosition) event(t, 'position-start', ms, position);
      t.capturePosition = { ms, elapsed, position, phase, index };
    }
    if (index !== null && t.captureBeat?.index !== index) {
      const continuous = t.captureBeat?.index === index - 1 && previous &&
        previous.index === index - 1 && position !== null && dt <= OSC_SAMPLE_GAP_MS;
      const wrapped = continuous && phase != null && previous.phase != null && previous.phase > phase;
      const beatPosition = wrapped ? crossingTime(previous.position, position, previous.phase, phase) : position;
      event(t, 'beat', ms, beatPosition, wrapped ? 'phase' : 'sample', bar, beat);
      t.captureBeat = { index };
    }
  }

  function updateSupplement(t, songKey) {
    const extra = lookupSupplement(library, t, songKey);
    if (extra) {
      db.prepare(`INSERT INTO track_supplements(track_id,artist,album,evidence_song_key,candidate_count,library_track_id)
        VALUES(?,?,?,?,?,?) ON CONFLICT(track_id) DO UPDATE SET artist=excluded.artist,album=excluded.album,
        evidence_song_key=excluded.evidence_song_key,candidate_count=excluded.candidate_count,
        library_track_id=excluded.library_track_id`)
        .run(t.id, extra.artist, extra.album, songKey ?? null, extra.count, extra.id);
    } else if (t.hasSupplement) {
      db.prepare('DELETE FROM track_supplements WHERE track_id=?').run(t.id);
    }
    t.hasSupplement = !!extra;
    t.supplementAlbum = extra?.id != null ? extra.album : null;
  }

  function stop(t, ms, offset, reason) {
    if (!t.span) return;
    endCapture(t, ms, reason);
    db.prepare('UPDATE playback SET ended_ms=?,end_byte=?,end_position_ms=?,end_reason=? WHERE id=?')
      .run(ms, offset, t.position ?? null, reason, t.span);
    t.span = undefined;
  }

  function end(t, ms, offset, reason) {
    if (!t.id) return;
    stop(t, ms, offset, reason);
    if (reason === 'unload' || reason === 'replacement') event(t, reason, ms);
    db.prepare('UPDATE tracks SET ended_ms=?,end_byte=?,end_reason=? WHERE id=?').run(ms, offset, reason, t.id);
  }

  function finish(ms, offset, reason) {
    for (const t of decks.values()) end(t, ms, offset, reason);
    decks.clear();
    if (session) db.prepare('UPDATE sessions SET closed_ms=?,close_reason=? WHERE id=?').run(ms, reason, session);
    session = undefined;
  }

  function observe(player, u, restored, address, ms, elapsed, offset) {
    if (sender !== address) {
      finish(ms, offset, 'sender-change');
      sender = address;
    }
    let t = decks.get(player) ?? {};
    const loaded = u['song/loaded'];
    if (loaded === 0) {
      // djay can send a reset key just before zero BPM, zero duration and unload.
      // Only restore previously supported fields, never overwrite the raw key.
      const prior = t.beforeKeyChange;
      if (prior && elapsed - prior.at <= 40 && t.zeroBpmAt >= prior.at && t.zeroDurationAt >= prior.at) {
        updateSupplement(t, prior.key);
      }
      end(t, ms, offset, 'unload');
      decks.delete(player);
      return;
    }
    const artist = label(u['song/artist']), title = label(u['song/title']);
    if (t.id && ((title && t.title && title !== t.title) || (artist && t.artist && artist !== t.artist))) {
      end(t, ms, offset, 'replacement');
      t = { playing: t.playing };
    }
    decks.set(player, t);
    if (Number.isFinite(u.time) && u.time >= 0) t.position = Math.round(u.time * 1000);
    const playing = u.playing === 1 || u.playing === 0;
    if (playing) t.playing = u.playing;
    const old = [t.artist, t.title, t.album, t.duration, t.bpm, t.songKey, t.playbackKey, t.live];
    const oldArtistOrigin = t.artistOrigin, oldAlbumOrigin = t.albumOrigin;
    if (restored) {
      t.artistOrigin = 'cache';
      t.albumOrigin = restored.album ? 'cache' : null;
      Object.assign(t, { artist: restored.artist, title: restored.title, album: restored.album,
        duration: Math.round(restored.duration * 1000) || null, bpm: restored.baseBpm,
        live: restored.liveBpm, playbackKey: restored.key });
    }
    if (artist) { t.artist = artist; t.artistOrigin = 'osc'; }
    if (title) t.title = title;
    const album = label(u['song/album']);
    if (album) { t.album = album; t.albumOrigin = 'osc'; }
    if (positive(u['song/duration'])) t.duration = Math.round(u['song/duration'] * 1000);
    if (positive(u['song/bpm'])) t.bpm = u['song/bpm'];
    if (u['song/bpm'] === 0) t.zeroBpmAt = elapsed;
    if (u['song/duration'] === 0) t.zeroDurationAt = elapsed;
    if (key(u['song/key']) !== null) t.songKey = u['song/key'];
    if (key(u.key) !== null) t.playbackKey = u.key;
    if (positive(u.bpm)) t.live = u.bpm;
    // Never carry motion evidence across a newly observed load or identity.
    if (!t.id && (loaded === 1 || restored || title || artist)) t.motion = undefined;
    const moving = startupMotion(t, u, ms, elapsed, offset);
    if (!t.id && loaded !== 1 && !restored && !title && !artist && !moving && t.playing !== 1) return;
    const fresh = !t.id;
    if (fresh) {
      t.player = player;
      const first = moving ?? { ms, elapsed, offset };
      if (!session) {
        session = db.prepare('INSERT INTO sessions(sender,started_ms,first_byte) VALUES(?,?,?)')
          .run(address, first.ms, first.offset).lastInsertRowid;
      } else if (moving) {
        db.prepare('UPDATE sessions SET started_ms=?,first_byte=? WHERE id=? AND first_byte>?')
          .run(first.ms, first.offset, session, first.offset);
      }
      t.id = db.prepare(`INSERT INTO tracks(session_id,player,origin,observed_ms,first_byte,first_elapsed_ms,match_status)
        VALUES(?,?,?,?,?,?,'incomplete')`).run(session, player, restored ? 'cache' : 'osc', first.ms, first.offset, first.elapsed).lastInsertRowid;
    }
    const firstLoad = loaded === 1 && !t.loaded;
    if (firstLoad) t.loaded = ms;
    const values = [t.artist, t.title, t.album, t.duration, t.bpm, t.songKey, t.playbackKey, t.live];
    if (fresh || firstLoad || t.artistOrigin !== oldArtistOrigin || t.albumOrigin !== oldAlbumOrigin ||
        values.some((v, i) => v !== old[i])) {
      const identityChanged = fresh || values.slice(0, 5).some((v, i) => v !== old[i]);
      if (identityChanged) t.match = candidate(library, t);
      if (identityChanged || t.songKey !== old[5]) {
        t.beforeKeyChange = !identityChanged && t.hasSupplement && old[5] != null
          ? { key: old[5], at: elapsed } : undefined;
        updateSupplement(t, t.songKey);
      }
      db.prepare(`UPDATE tracks SET artist=?,title=?,album=?,duration_ms=?,base_bpm=?,song_key=?,
        playback_key=?,live_bpm=?,artist_origin=?,album_origin=?,loaded_ms=?,library_track_id=?,match_status=? WHERE id=?`)
        .run(...values.map(v => v ?? null), t.artistOrigin ?? null, t.albumOrigin ?? null, t.loaded ?? null, ...t.match, t.id);
    }
    if (firstLoad) event(t, 'load', ms);
    const section = Object.hasOwn(u, 'segment/type') ? label(u['segment/type']) ?? null : t.section;
    const sectionChanged = section !== t.section;
    t.section = section;
    if ((t.playing === 1 || moving) && !t.span) {
      const start = moving ?? { ms, offset, position: t.position };
      const origin = moving ? 'motion' : playing ? 'osc' : 'continuation';
      t.span = db.prepare(`INSERT INTO playback(track_id,started_ms,start_byte,start_position_ms,start_origin)
        VALUES(?,?,?,?,?)`).run(t.id, start.ms, start.offset, start.position ?? null, origin).lastInsertRowid;
      event(t, 'start', start.ms, moving?.position ?? positionMs(u), origin);
      if (section) event(t, 'section', ms, positionMs(u), section);
      t.motion = null;
    } else if (t.playing === 0) stop(t, ms, offset, 'stop');
    else if (t.span && sectionChanged) {
      event(t, 'section', ms, positionMs(u), section);
    }
    if (t.span) capture(t, u, ms, elapsed);
  }

  return {
    apply(batch) {
      // SQLite rollback alone cannot restore generated IDs or the last deck state.
      const before = new Map([...decks].map(([player, track]) => [player, { ...track }]));
      const previousSession = session, previousSender = sender, previousRecording = recording;
      const previousPreview = preview;
      db.exec('BEGIN');
      try {
        for (const event of batch) {
          if (event.capture !== undefined) changeCapture(event.capture, event.ms);
          else if (event.reason) finish(event.ms, event.offset, event.reason);
          else observe(event.player, event.update, event.restored, event.address, event.ms, event.elapsed, event.offset);
        }
        db.exec('COMMIT');
      } catch (error) {
        decks = before;
        session = previousSession;
        sender = previousSender;
        recording = previousRecording;
        preview = previousPreview;
        if (db.isTransaction) db.exec('ROLLBACK');
        throw error;
      }
      return [...decks].flatMap(([player, track]) => {
        const previous = before.get(player);
        const album = track.supplementAlbum;
        if (!album || (previous?.id === track.id && previous.supplementAlbum === album)) return [];
        return [{ player, title: track.title, album }];
      });
    },
    captureStatus,
    close() {
      try { library?.close(); } finally { db.close(); }
    }
  };
}

// Never log exception text, SQL, file paths, sender addresses or OSC payloads.
function diagnostic(error) {
  const code = error?.errcode;
  if (Number.isSafeInteger(code)) {
    const name = ({ 5: 'SQLITE_BUSY', 6: 'SQLITE_LOCKED', 8: 'SQLITE_READONLY',
      10: 'SQLITE_IOERR', 11: 'SQLITE_CORRUPT', 13: 'SQLITE_FULL', 14: 'SQLITE_CANTOPEN',
      19: 'SQLITE_CONSTRAINT' })[code & 255] ?? 'SQLITE_ERROR';
    return name + ' (' + code + ')';
  }
  return ['EACCES', 'ENOENT', 'ENOSPC', 'EPERM', 'EROFS'].includes(error?.code) ? error.code : 'HISTORY_ERROR';
}

const maxPending = 8192;
const batchSize = 128;

export function openHistory(directory, libraryPath = join(directory, 'library.sqlite'), logger = console, captureInitially = true) {
  let connection, timer, failures = 0, closed = false;
  const pending = [];

  function flush() {
    timer = undefined;
    const batch = pending.slice(0, batchSize);
    let albums = [];
    try {
      connection ??= connectHistory(directory, libraryPath, captureInitially);
      if (batch.length) albums = connection.apply(batch);
    } catch (error) {
      const delay = Math.min(2000, 50 * 2 ** Math.min(failures, 6));
      if (!failures || failures % 30 === 0) {
        const stage = connection ? 'write' : 'open';
        logger.warn(`[djay OSC] History ${stage} failed: ${diagnostic(error)}. Retry in ${delay} ms.`);
      }
      failures++;
      if (!closed) timer = setTimeout(flush, delay);
      return false;
    }
    pending.splice(0, batch.length);
    for (const { player, title, album } of albums) {
      const labels = [title, album].map(value => JSON.stringify(value).slice(1, -1));
      logger.info(`[djay OSC] D${player} · ${labels[0]} · Album ${labels[1]} (Library)`);
    }
    if (failures) logger.info('[djay OSC] History resumed');
    failures = 0;
    if (pending.length && !closed) timer = setTimeout(flush, 0);
    return true;
  }

  flush();
  return {
    captureStatus() {
      if (closed || !connection) return null;
      return { ...connection.captureStatus(), pending: pending.length };
    },
    setCapture(enabled, ms) {
      if (closed || !connection || pending.length) return false;
      try {
        connection.apply([{ capture: enabled, ms }]);
        return true;
      } catch (error) {
        logger.warn('[djay OSC] Capture command failed: ' + diagnostic(error));
        return false;
      }
    },
    observe(player, update, restored, address, ms, elapsed, offset) {
      if (closed) return;
      if (pending.length >= maxPending) {
        // Never join playback across events that could no longer be retained.
        const first = pending[0];
        pending.length = 0;
        pending.push({ reason: 'history-gap', ms: first.ms, offset: first.offset });
        logger.warn('[djay OSC] History buffer full. Pending observations lost.');
      }
      pending.push({ player, update, restored, address, ms, elapsed, offset });
      if (!timer) flush();
    },
    async close(ms, offset, reason = 'recorder-close') {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      pending.push({ reason, ms, offset });
      let retries = 0;
      while (pending.length) {
        if (flush()) continue;
        if (++retries > 5) {
          logger.warn('[djay OSC] History closed with unsaved observations.');
          pending.length = 0;
          break;
        }
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      try { connection?.close(); }
      catch (error) { logger.warn('[djay OSC] History close failed: ' + diagnostic(error)); }
    }
  };
}
