import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { readLibraryCatalog } from './library/catalog';

test('library catalog searches and sorts before paging and tolerates missing Lyrics links', t => {
  const dir = mkdtempSync(join(tmpdir(), 'prodj-catalog-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'library.sqlite');
  const db = new DatabaseSync(path);
  db.exec(`CREATE TABLE tracks(id, title, artist, album, duration_ms, bpm_x100, musical_key_id,
      musical_key, is_active, file_path);
    CREATE VIEW v_library_tracks AS SELECT * FROM tracks WHERE is_active=1;
    CREATE TABLE musical_keys(id, camelot_number, camelot_letter);
    CREATE TABLE beatgrids(track_id);
    CREATE TABLE song_structures(track_id, phrase_count);
    CREATE TABLE waveforms(track_id);
    INSERT INTO musical_keys VALUES (1, 8, 'A');
    INSERT INTO beatgrids VALUES (28);
    INSERT INTO song_structures VALUES (28, 1);
    INSERT INTO waveforms VALUES (28);
    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<29)
    INSERT INTO tracks SELECT i, 'Track ' || printf('%02d', i),
      CASE WHEN i=28 THEN 'Ähnlich' ELSE 'Beispiel' END, 'Album', 180000, 9000+i*100, 1,
      'Am', i<29, 'private' FROM n;`);
  db.close();

  const read = (query: string) => readLibraryCatalog(path, new URLSearchParams(query));
  assert.equal(read('').tracks.length, 25);
  assert.equal(read('page=9').tracks.at(-1)?.title, 'Track 28');
  assert.equal(read('sort=bpm&direction=desc').tracks[0]?.bpm, 118);
  const filtered = read('artist=ähnlich&key=8a');
  assert.deepEqual([filtered.total, filtered.filtered], [28, 1]);
  assert.deepEqual({ ...filtered.tracks[0] }, {
    title: 'Track 28', artist: 'Ähnlich', album: 'Album', durationMs: 180000, bpm: 118,
    key: '8A', hasBeatgrid: 1, hasPhrases: 1, hasWaveform: 1, lrclibId: null,
  });
  assert.equal(read('title=%25').filtered, 0);

  const withLinks = new DatabaseSync(path);
  withLinks.exec('CREATE TABLE track_lyrics_links(track_id, lrclib_id); INSERT INTO track_lyrics_links VALUES (28, 123);');
  withLinks.close();
  assert.equal(read('sort=lrclibId').tracks[0]?.lrclibId, 123);
});
