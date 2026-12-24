import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { importAnalysis } from './library/analysis';
import { importLibrary } from './library/import';
import { normalizeMusicalKey } from '../domain/djay-key';

function fixture(t: { after(fn: () => void): void }) {
  const root = mkdtempSync(join(tmpdir(), 'library-test-'));
  const source = join(root, 'source.sqlite');
  const db = new DatabaseSync(source);
  t.after(() => { db.close(); rmSync(root, { recursive: true, force: true }); });
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE djmdProperty(DBVersion); INSERT INTO djmdProperty VALUES('test');
    CREATE TABLE djmdArtist(ID,Name,rb_local_deleted); INSERT INTO djmdArtist VALUES('1','Example',0);
    CREATE TABLE djmdAlbum(ID,Name,AlbumArtistID,Compilation,rb_local_deleted);
    INSERT INTO djmdAlbum VALUES('2','Album','1',0,0);
    CREATE TABLE djmdKey(ID,ScaleName,rb_local_deleted); INSERT INTO djmdKey VALUES('3','Am',0);
    CREATE TABLE djmdGenre(ID,Name,rb_local_deleted); INSERT INTO djmdGenre VALUES('4','Genre',0);
    CREATE TABLE djmdLabel(ID,Name,rb_local_deleted);
    CREATE TABLE djmdMixerParam(ContentID,GainHigh,GainLow,PeakHigh,PeakLow,rb_local_deleted);
    INSERT INTO djmdMixerParam VALUES('5',0,1,2,3,0);
    CREATE TABLE djmdContent(MasterDBID,MasterSongID,ID,UUID,Title,Subtitle,Length,BPM,ReleaseYear,
      ReleaseDate,TrackNo,DiscNo,ISRC,Rating,ColorID,Commnt,DJPlayCount,StockDate,updated_at,FileNameL,
      FolderPath,FileType,FileSize,BitRate,BitDepth,SampleRate,ServiceID,AnalysisDataPath,ImagePath,
      Lyricist,ArtistID,RemixerID,OrgArtistID,ComposerID,AlbumID,GenreID,KeyID,LabelID,rb_local_deleted);
    INSERT INTO djmdContent(MasterDBID,MasterSongID,ID,Title,Length,BPM,ArtistID,ComposerID,AlbumID,GenreID,KeyID,rb_local_deleted)
    VALUES('17','25','5','Über ''Test''',123,12550,'1','1','2','4','3',0),
      ('17','26','6','Other',12,0,NULL,NULL,NULL,NULL,'3',0),
      ('17','27','7','Deleted',123,12000,NULL,NULL,NULL,NULL,NULL,1);`);
  return { db, root, source, target: join(root, 'library.sqlite') };
}

test('first import reads committed WAL data, retains incomplete tracks, and leaves analysis empty', t => {
  const { root, source, target } = fixture(t);
  const original = readFileSync(source);
  const result = importLibrary(source, root);
  assert.equal(result.tracks, 2);
  assert.equal(result.issues, 2);
  assert.deepEqual(readFileSync(source), original);
  assert.equal(statSync(target).mode & 0o777, 0o600);
  const db = new DatabaseSync(target, { readOnly: true });
  try {
    const row = db.prepare("SELECT * FROM v_library_tracks WHERE source_track_id='5'").get()!;
    assert.equal(row.artist, 'Example');
    assert.equal(row.album, 'Album');
    assert.equal(row.genre, 'Genre');
    assert.equal(row.duration_ms, 123000);
    assert.equal(row.bpm_x100, 12550);
    assert.equal(db.prepare('SELECT peak_low FROM audio_properties WHERE track_id=?').get(row.id)?.peak_low, 3);
    assert.equal(db.prepare('SELECT camelot FROM v_harmonic_mixing LIMIT 1').get()?.camelot, '8A');
    assert.equal(db.prepare('SELECT count(*) n FROM track_artists').get()?.n, 2);
    assert.equal(db.prepare('SELECT count(*) n FROM tracks WHERE bpm_x100 IS NULL').get()?.n, 1);
    assert.equal(db.prepare('SELECT max(open_issues) n FROM v_track_quality').get()?.n, 2);
    assert.equal(db.prepare('SELECT active_tracks FROM v_library_statistics').get()?.active_tracks, 2);
    assert.equal(db.prepare('SELECT sum(waveform_count) n FROM v_track_analysis').get()?.n, 0);
    assert.equal(db.prepare('SELECT status FROM import_runs').get()?.status, 'complete');
    assert.equal(db.prepare('PRAGMA foreign_key_check').get(), undefined);
    for (const table of ['artwork','beatgrids','song_structures','phrases','cue_points','source_files','playlists','tags','histories']) {
      assert.equal(db.prepare('SELECT count(*) n FROM ' + table).get()?.n, 0);
    }
  } finally { db.close(); }
  const bytes = readFileSync(target);
  assert.throws(() => importLibrary(source, root), /already exists/);
  assert.deepEqual(readFileSync(target), bytes);
});

test('duplicate source identity never publishes a partial database', t => {
  const { db, root, source } = fixture(t);
  db.exec("UPDATE djmdContent SET MasterSongID='25'");
  const before = readdirSync(root);
  assert.throws(() => importLibrary(source, root), /UNIQUE/);
  assert.deepEqual(readdirSync(root), before);
});

test('key names share the Camelot mapping while unknown values remain unclassified', () => {
  assert.deepEqual(normalizeMusicalKey('1B'), normalizeMusicalKey('B'));
  assert.deepEqual(normalizeMusicalKey('8A'), normalizeMusicalKey('Am'));
  assert.deepEqual(normalizeMusicalKey('Dbm'), normalizeMusicalKey('C#m'));
  assert.equal(normalizeMusicalKey('unknown'), null);
});

function analysisFixture(t: Parameters<typeof fixture>[0], endBeat = 3) {
  const paths = fixture(t);
  const { root, db, source } = paths;
  db.exec(`UPDATE djmdContent SET AnalysisDataPath='/'||ID||'.DAT';
    CREATE TABLE contentFile(ContentID,Path,Size,Hash,rb_local_deleted);`);
  const ref = db.prepare('INSERT INTO contentFile VALUES(?,?,?,?,0)');
  const grid = Buffer.alloc(40);
  grid.write('PQTZ');
  grid.writeUInt32BE(24, 4);
  grid.writeUInt32BE(40, 8);
  grid.writeUInt32BE(2, 20);
  for (let i=0; i<2; i++) {
    grid.writeUInt16BE(i+1, 24 + i*8);
    grid.writeUInt16BE(12000, 26 + i*8);
    grid.writeUInt32BE(i*500, 28 + i*8);
  }
  const pssi = Buffer.alloc(56);
  pssi.write('PSSI');
  pssi.writeUInt32BE(32, 4);
  pssi.writeUInt32BE(56, 8);
  pssi.writeUInt32BE(24, 12);
  pssi.writeUInt16BE(1, 16);
  pssi.writeUInt16BE(3, 18);
  pssi.writeUInt16BE(endBeat, 26);
  pssi.writeUInt16BE(1, 34);
  pssi.writeUInt16BE(3, 36);
  for (const id of ['5','6']) {
    for (const ext of ['DAT','EXT']) {
      const tag = id === '6' ? Buffer.alloc(0) : ext === 'DAT' ? grid : pssi;
      const file = Buffer.concat([Buffer.alloc(12), tag]);
      file.write('PMAI');
      file.writeUInt32BE(12, 4);
      file.writeUInt32BE(file.length, 8);
      const name = id+'.'+ext;
      writeFileSync(join(root, name), file);
      ref.run(id, '/'+name, file.length, name === '5.DAT' ? '0'.repeat(32) : null);
    }
  }
  importLibrary(source, root);
  return { ...paths, grid };
}

test('analysis preserves PQTZ bytes, phrase codes and exclusive limits without changing metadata', async t => {
  const { root, source, target, grid } = analysisFixture(t);
  assert.deepEqual(await importAnalysis(target, source, root),
    { tracks: 2, grids: 1, structures: 1, phrases: 1, issues: 3 });
  const db = new DatabaseSync(target, { readOnly: true });
  try {
    assert.deepEqual(Buffer.from(db.prepare('SELECT data FROM beatgrids').get()!.data as Uint8Array), grid.subarray(24));
    assert.deepEqual({ ...db.prepare('SELECT kind,source_kind,end_beat_exclusive FROM phrases').get() },
      { kind: 'verse-1b', source_kind: 3, end_beat_exclusive: 3 });
    assert.equal(db.prepare('SELECT count(*) n FROM source_files').get()?.n, 4);
    assert.deepEqual(db.prepare('SELECT code FROM validation_issues WHERE import_id=2 ORDER BY code').all().map(row => row.code),
      ['BEATGRID_MISSING','PHRASES_MISSING','SOURCE_HASH_MISMATCH']);
    assert.equal(db.prepare('SELECT count(*) n FROM validation_issues WHERE import_id=1').get()?.n, 2);
    assert.equal(db.prepare('SELECT count(*) n FROM waveforms').get()?.n, 0);
  } finally { db.close(); }
  await assert.rejects(importAnalysis(target, source, root), /already imported/);
});

test('out-of-grid phrases remain intact and flagged', async t => {
  const { root, source, target } = analysisFixture(t, 12);
  await importAnalysis(target, source, root);
  const db = new DatabaseSync(target, { readOnly: true });
  try {
    const row = db.prepare(`SELECT end_beat_exclusive FROM phrases JOIN validation_issues USING(track_id)
      WHERE code='PHRASE_END_OUT_OF_RANGE'`).get();
    assert.equal(row?.end_beat_exclusive, 12);
  } finally { db.close(); }
});

test('identity mismatch or malformed later file rolls back the entire analysis pass', async t => {
  const { db, root, source, target } = analysisFixture(t);
  const original = readFileSync(target);
  db.exec("UPDATE djmdContent SET MasterSongID='999' WHERE ID='6'");
  await assert.rejects(importAnalysis(target, source, root), /identity mismatch/);
  assert.deepEqual(readFileSync(target), original);
  db.exec("UPDATE djmdContent SET MasterSongID='26' WHERE ID='6'");
  writeFileSync(join(root, '6.EXT'), 'bad');
  await assert.rejects(importAnalysis(target, source, root), /Invalid ANLZ/);
  assert.deepEqual(readFileSync(target), original);
});
