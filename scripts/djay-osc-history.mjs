import { closeSync, existsSync, lstatSync, openSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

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
    db.exec('PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF');
    const version = db.prepare('PRAGMA user_version').get().user_version;
    if (!version && !db.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get()) {
      db.exec('BEGIN;' + schema + 'COMMIT');
    } else if (version !== 1 || !db.prepare("SELECT 1 FROM sqlite_schema WHERE name='playback'").get()) {
      throw new Error('Unknown history database');
    }
    return db;
  } catch (error) { db.close(); throw error; }
}

const label = v => typeof v === 'string' && v.trim() && v !== '[redacted]' ? v.trim() : null;
const key = v => Number.isInteger(v) && v >= 0 && v <= 23 ? v : null;
const positive = v => Number.isFinite(v) && v > 0 ? v : null;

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

/** One continuous sender per session. Offsets point into the existing redacted NDJSON. */
export function openHistory(directory, libraryPath = join(directory, 'library.sqlite')) {
  const db = openPrivate(directory);
  let library, session, sender;
  try { if (existsSync(libraryPath)) library = new DatabaseSync(libraryPath, { readOnly: true }); }
  catch { /* The recorder also works without a library. */ }
  const decks = new Map();

  function stop(t, ms, offset, reason) {
    if (!t.span) return;
    db.prepare('UPDATE playback SET ended_ms=?,end_byte=?,end_position_ms=?,end_reason=? WHERE id=?')
      .run(ms, offset, t.position ?? null, reason, t.span);
    t.span = undefined;
  }

  function end(t, ms, offset, reason) {
    if (!t.id) return;
    stop(t, ms, offset, reason);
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
    if (restored) {
      Object.assign(t, { artist: restored.artist, title: restored.title, album: restored.album,
        duration: Math.round(restored.duration * 1000) || null, bpm: restored.baseBpm,
        live: restored.liveBpm, playbackKey: restored.key });
    }
    const old = [t.artist, t.title, t.album, t.duration, t.bpm, t.songKey, t.playbackKey, t.live];
    if (artist) t.artist = artist;
    if (title) t.title = title;
    if (label(u['song/album'])) t.album = label(u['song/album']);
    if (positive(u['song/duration'])) t.duration = Math.round(u['song/duration'] * 1000);
    if (positive(u['song/bpm'])) t.bpm = u['song/bpm'];
    if (key(u['song/key']) !== null) t.songKey = u['song/key'];
    if (key(u.key) !== null) t.playbackKey = u.key;
    if (positive(u.bpm)) t.live = u.bpm;
    if (!t.id && loaded !== 1 && !restored && !title && !artist) return;
    const fresh = !t.id;
    if (fresh) {
      session ??= db.prepare('INSERT INTO sessions(sender,started_ms,first_byte) VALUES(?,?,?)')
        .run(address, ms, offset).lastInsertRowid;
      t.id = db.prepare(`INSERT INTO tracks(session_id,player,origin,observed_ms,first_byte,first_elapsed_ms,match_status)
        VALUES(?,?,?,?,?,?,'incomplete')`).run(session, player, restored ? 'cache' : 'osc', ms, offset, elapsed).lastInsertRowid;
    }
    const firstLoad = loaded === 1 && !t.loaded;
    if (firstLoad) t.loaded = ms;
    const values = [t.artist, t.title, t.album, t.duration, t.bpm, t.songKey, t.playbackKey, t.live];
    if (fresh || firstLoad || values.some((v, i) => v !== old[i])) {
      if (fresh || values.slice(0, 5).some((v, i) => v !== old[i])) t.match = candidate(library, t);
      db.prepare(`UPDATE tracks SET artist=?,title=?,album=?,duration_ms=?,base_bpm=?,song_key=?,
        playback_key=?,live_bpm=?,loaded_ms=?,library_track_id=?,match_status=? WHERE id=?`)
        .run(...values.map(v => v ?? null), t.loaded ?? null, ...t.match, t.id);
    }
    if (t.playing === 1 && !t.span) {
      t.span = db.prepare('INSERT INTO playback(track_id,started_ms,start_byte,start_position_ms) VALUES(?,?,?,?)')
        .run(t.id, ms, offset, t.position ?? null).lastInsertRowid;
    } else if (t.playing === 0) stop(t, ms, offset, 'stop');
  }

  return {
    observe,
    close(ms, offset, reason = 'recorder-close') {
      try { finish(ms, offset, reason); } finally { library?.close(); db.close(); }
    }
  };
}
