import { openPlaybackLibrary } from './library/playback';
import { linkLighting } from './library/lighting';
import { LightingDatabase } from './lighting-database';
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import sharp from 'sharp';
import { checkLibrary } from './library/check';
import { syncLibrary } from './library/sync';
import { importMedia } from './library/media';
import { importAnalysis } from './library/analysis';
import { importLibrary } from './library/import';
import { importPlaylists } from './library/playlists';
import { resolveOscLrclibId } from './osc-lrclib-log';
import { backfillLrclibIds } from './library/lrclib-backfill';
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
    for (const table of ['artwork','beatgrids','song_structures','phrases','cue_points','source_files','playlists','tags','histories','track_lyrics_links']) {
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

function waveBlock(name: string, width: number, header: number, count = 2) {
  const block = Buffer.alloc(header + width * count);
  block.write(name);
  block.writeUInt32BE(header, 4);
  block.writeUInt32BE(block.length, 8);
  if (name === 'PWAV' || name === 'PWV2') block.writeUInt32BE(count, 12);
  else {
    block.writeUInt32BE(width, 12);
    block.writeUInt32BE(count, 16);
  }
  for (let i = header; i < block.length; i++) block[i] = i - header + 1;
  return block;
}

async function mediaFixture(t: Parameters<typeof fixture>[0], missing = false) {
  const ctx = analysisFixture(t);
  const { root, db, source, target } = ctx;
  const jpeg = await sharp({ create: { width: 4, height: 3, channels: 3, background: 'blue' } }).jpeg().toBuffer();
  const local = new DatabaseSync(target);
  try {
    for (const id of ['5', '6']) {
      const blocks = {
        DAT: [waveBlock('PWAV', 1, 20), waveBlock('PWV2', 1, 20)],
        EXT: [waveBlock('PWV3', 1, 24, 1), waveBlock('PWV4', 6, 24), waveBlock('PWV5', 2, 24)],
        '2EX': [waveBlock('PWV6', 3, 20), waveBlock('PWV7', 3, 24)]
      };
      for (const [type, tags] of Object.entries(blocks)) {
        const path = join(root, id + '.' + type);
        const data = Buffer.concat([type === '2EX' ? Buffer.alloc(12) : readFileSync(path), ...tags]);
        data.write('PMAI');
        data.writeUInt32BE(12, 4);
        data.writeUInt32BE(data.length, 8);
        writeFileSync(path, data);
      }
      db.prepare('INSERT INTO contentFile VALUES(?,?,NULL,NULL,0)').run(id, '/' + id + '.2EX');
      if (missing && id === '6') continue;
      const name = '/' + id + '.jpg';
      local.prepare('UPDATE audio_properties SET image_path=? WHERE track_id=(SELECT id FROM tracks WHERE source_track_id=?)').run(name, id);
      db.prepare('UPDATE djmdContent SET ImagePath=? WHERE ID=?').run(name, id);
      db.prepare('INSERT INTO contentFile VALUES(?,?,?,NULL,0)').run(id, name, jpeg.length);
      writeFileSync(join(root, name), jpeg);
    }
  } finally { local.close(); }
  await importAnalysis(target, source, root);
  return { ...ctx, jpeg };
}

test('media preserves packed samples, distinct lengths and byte-identical shared artwork', async t => {
  const { target, source, root, jpeg } = await mediaFixture(t);
  assert.deepEqual(await importMedia(target, source, root),
    { tracks: 2, waveforms: 14, covers: 2, uniqueImages: 1, issues: 2 });
  const db = new DatabaseSync(target, { readOnly: true });
  try {
    const cover = db.prepare('SELECT * FROM artwork').get()!;
    assert.equal(cover.width, 4);
    assert.equal(cover.height, 3);
    assert.deepEqual(Buffer.from(cover.data as Uint8Array), jpeg);
    assert.equal(db.prepare('SELECT count(*) n FROM tracks WHERE artwork_id=?').get(cover.id)?.n, 2);
    const detail = db.prepare("SELECT * FROM waveforms WHERE type='PWV7'").get()!;
    assert.deepEqual(Buffer.from(detail.data as Uint8Array), Buffer.from([1,2,3,4,5,6]));
    assert.equal(detail.samples_per_second, 150);
    assert.equal(db.prepare('SELECT count(*) n FROM waveforms WHERE samples_per_second IS NULL').get()?.n, 8);
    assert.equal(db.prepare('SELECT count(*) n FROM source_files').get()?.n, 8);
    assert.equal(db.prepare("SELECT count(*) n FROM validation_issues WHERE code='WAVEFORM_LENGTH_DIFFERENCE'").get()?.n, 2);
  } finally { db.close(); }
  await assert.rejects(importMedia(target, source, root), /already imported/);
});

test('missing artwork leaves a NULL link while all waveforms are retained', async t => {
  const { target, source, root } = await mediaFixture(t, true);
  const result = await importMedia(target, source, root);
  assert.equal(result.covers, 1);
  assert.equal(result.waveforms, 14);
  const db = new DatabaseSync(target, { readOnly: true });
  try {
    assert.equal(db.prepare("SELECT artwork_id FROM tracks WHERE source_track_id='6'").get()?.artwork_id, null);
    assert.ok(db.prepare("SELECT 1 FROM validation_issues WHERE code='ARTWORK_MISSING'").get());
  } finally { db.close(); }
});

test('media rejects changed DAT, mismatched identities and damaged 2EX without partial writes', async t => {
  const { target, source, root, db } = await mediaFixture(t);
  const original = readFileSync(target);
  const path = join(root, '6.DAT');
  const bytes = readFileSync(path);
  writeFileSync(path, 'changed');
  await assert.rejects(importMedia(target, source, root), /changed since/);
  writeFileSync(path, bytes);
  db.exec("UPDATE djmdContent SET MasterSongID='99' WHERE ID='6'");
  await assert.rejects(importMedia(target, source, root), /identity mismatch/);
  db.exec("UPDATE djmdContent SET MasterSongID='26' WHERE ID='6'");
  const malformed = readFileSync(join(root, '6.2EX'));
  malformed.writeUInt32BE(100, 28);
  writeFileSync(join(root, '6.2EX'), malformed);
  await assert.rejects(importMedia(target, source, root), /waveform length/);
  assert.deepEqual(readFileSync(target), original);
});

async function syncFixture(t: Parameters<typeof fixture>[0]) {
  const ctx = await mediaFixture(t);
  const { root, source, target } = ctx;
  await importMedia(target, source, root);
  return { ...ctx, sync: () => syncLibrary(target, source, root) };
}

test('live artwork resolves local metadata and covers without guessing between different releases', async t => {
  const { target } = await syncFixture(t);
  const library = new DatabaseSync(target);
  const playback = openPlaybackLibrary(target);
  t.after(() => { playback.close(); library.close(); });
  const track = { title: "Über 'Test'", artist: 'Example', album: 'Album', duration: 123500 };
  const artwork = playback.findTrackArtwork(track);
  assert.equal(artwork?.title, track.title);
  assert.equal(artwork?.artist, track.artist);
  assert.equal(artwork?.album, track.album);
  assert.ok(artwork?.jpg);
  assert.deepEqual(playback.findTrackArtwork({ ...track, artist: null, album: null }), artwork);
  assert.equal(playback.findTrackArtwork({ ...track, album: 'Different release' }), null);
  assert.equal(playback.findTrackArtwork({ ...track, duration: 124001 }), null);
  assert.equal(playback.findLinkedLyricsTrack(track), undefined);
  const unlinked = playback.findLyricsLink(track);
  assert.equal(unlinked.status, 'not-linked');
  library.exec(`INSERT INTO track_lyrics_links(track_id,lrclib_id)
    SELECT id,123 FROM tracks WHERE source_track_id='5'`);
  assert.deepEqual(playback.findLinkedLyricsTrack({ ...track, album: null }), { ...track, duration: 123000 });
  assert.deepEqual(playback.findLyricsLink(track), { status: 'linked', id: 123, track: { ...track, duration: 123000 } });
  assert.equal(playback.findLinkedLyricsTrack({ ...track, album: 'Different release' }), undefined);
  assert.equal(playback.findLinkedLyricsTrack({ ...track, duration: 124001 }), undefined);
  library.exec("UPDATE tracks SET artwork_id=NULL WHERE source_track_id='6'");
  assert.deepEqual(playback.findTrackArtwork({ title: 'Other', duration: 12000 }),
    { title: 'Other', artist: null, album: null, jpg: null });

  library.exec(`UPDATE tracks SET title=(SELECT title FROM tracks WHERE source_track_id='5'), duration_ms=123000
    WHERE source_track_id='6'`);
  assert.equal(playback.findTrackArtwork({ ...track, artist: null, album: null }), null);
  assert.deepEqual(playback.findTrackArtwork(track), artwork);
  library.exec(`UPDATE tracks SET (album_id,artwork_id)=(SELECT album_id,artwork_id FROM tracks WHERE source_track_id='5')
    WHERE source_track_id='6';
    INSERT INTO track_artists SELECT (SELECT id FROM tracks WHERE source_track_id='6'),artist_id,role,position
    FROM track_artists WHERE track_id=(SELECT id FROM tracks WHERE source_track_id='5') AND role='artist'`);
  assert.deepEqual(playback.findTrackArtwork(track), artwork);
  assert.equal(playback.findLinkedLyricsTrack(track), undefined);
  assert.deepEqual(playback.findLyricsLink(track), { status: 'ambiguous' });
});

test('automatic LRCLIB lookup saves only the ID and preserves an existing link', async t => {
  const { target } = await syncFixture(t);
  const playback = openPlaybackLibrary(target);
  t.after(() => playback.close());
  const identity = { title: "Über 'Test'", artist: 'Example', album: 'Album', duration: 123000 };
  const candidate = playback.findLyricsLink(identity);
  assert.equal(candidate.status, 'not-linked');
  const row = { id: 123, trackName: identity.title, artistName: identity.artist, albumName: identity.album, duration: 123 };
  const resolve = resolveOscLrclibId(target, { fetch: async () => Response.json([row]) });
  assert.deepEqual(await resolve({ ...candidate, track: { ...identity, duration: 124000 } }), { status: 'not-found' });
  assert.deepEqual(await resolve({ ...candidate, trackId: candidate.trackId + 999 }), { status: 'changed' });
  assert.deepEqual(await resolve(candidate), { status: 'matched', id: 123 });
  assert.deepEqual(playback.findLyricsLink(identity), { status: 'linked', id: 123, track: identity });
  row.id = 456;
  assert.deepEqual(await resolve(candidate), { status: 'changed' });
  assert.deepEqual(playback.findLyricsLink(identity), { status: 'linked', id: 123, track: identity });
});

test('LRCLIB backfill defaults to read-only and writes only unique IDs in write mode', async t => {
  const { target } = await syncFixture(t);
  const db = new DatabaseSync(target);
  t.after(() => db.close());
  const ids = db.prepare('SELECT track_id,lrclib_id FROM track_lyrics_links ORDER BY track_id');
  const seen: number[] = [];
  const logged: string[] = [];
  const options = {
    limit: 1, log: (line: string) => logged.push(line), wait: async () => {},
    lookup: async ({ id }: { id: number }) => { seen.push(id); return { status: 'matched', id: 123 } as const; },
  };
  const dryRun = await backfillLrclibIds(target, options);
  assert.equal(dryRun.selected, 1);
  assert.equal(dryRun.matched, 1);
  assert.equal(dryRun.saved, 0);
  assert.deepEqual(ids.all(), []);
  assert.deepEqual(logged, [`Library ${seen[0]} · LRCLIB 123 · eindeutiger Treffer`]);

  const writeRun = await backfillLrclibIds(target, { ...options, write: true });
  assert.equal(writeRun.saved, 1);
  assert.deepEqual(ids.all().map(row => ({ ...row })), [{ track_id: seen[0], lrclib_id: 123 }]);
  const next = await backfillLrclibIds(target, options);
  assert.equal(next.matched, 0);
  assert.deepEqual(seen, [seen[0], seen[0]]);
});

test('LRCLIB backfill honors Retry-After and leaves ties open', async t => {
  const { target } = await syncFixture(t);
  const delays: number[] = [];
  let requests = 0;
  const result = await backfillLrclibIds(target, {
    limit: 1, write: true, log() {}, wait: async ms => { delays.push(ms); },
    lookup: async () => ++requests === 1 ? { status: 'unavailable', retryAfterMs: 3000 } : { status: 'ambiguous' },
  });
  assert.deepEqual(delays, [3000]);
  assert.equal(result.open, 1);
  assert.equal(result.saved, 0);
});

function addPlaylists(db: DatabaseSync) {
  db.exec(`CREATE TABLE djmdPlaylist(ID,ParentID,Name,Seq,Attribute,SmartList,rb_local_deleted);
    INSERT INTO djmdPlaylist VALUES('a','root','Folder',1,1,NULL,0),('b','a','Set',2,0,NULL,0),
      ('c','root','Smart',3,4,'<RULE/>',0),('z','root','Deleted',4,0,NULL,1);
    CREATE TABLE djmdSongPlaylist(PlaylistID,ContentID,TrackNo,rb_local_deleted);
    INSERT INTO djmdSongPlaylist VALUES('b','5',1,0),('b','6',2,0),('b','5',3,0),
      ('b','7',4,0),('b','6',5,1),('z','5',1,0)`);
}

test('first import keeps playlist hierarchy, source order and duplicate tracks', t => {
  const { db, root, source, target } = fixture(t);
  addPlaylists(db);
  importLibrary(source, root);
  const local = new DatabaseSync(target, { readOnly: true });
  try {
    assert.equal(local.prepare(`SELECT parent.name FROM playlists child JOIN playlists parent ON parent.id=child.parent_id
      WHERE child.source_playlist_id='b'`).get()?.name, 'Folder');
    assert.equal(local.prepare("SELECT smart_list FROM playlists WHERE source_playlist_id='c'").get()?.smart_list, '<RULE/>');
    assert.deepEqual(local.prepare(`SELECT t.source_track_id FROM playlist_tracks e JOIN tracks t ON t.id=e.track_id
      ORDER BY e.position`).all().map(row => row.source_track_id), ['5','6','5']);
    assert.equal(local.prepare('SELECT count(*) n FROM playlists').get()?.n, 3);
  } finally { local.close(); }
});

test('backfill and incremental sync update playlists independently of tracks', async t => {
  const { db, source, target, sync } = await syncFixture(t);
  addPlaylists(db);
  assert.deepEqual(importPlaylists(target, source), { changed: true, playlists: 3, entries: 3 });
  assert.deepEqual(importPlaylists(target, source), { changed: false, playlists: 3, entries: 3 });
  const local = new DatabaseSync(target, { readOnly: true });
  try {
    const playlist = local.prepare("SELECT id,parent_id,name FROM playlists WHERE source_playlist_id='b'");
    const id = playlist.get()?.id;
    db.exec(`UPDATE djmdPlaylist SET rb_local_deleted=1 WHERE ID='a';
      UPDATE djmdPlaylist SET Name='Set neu',ParentID='root' WHERE ID='b';
      UPDATE djmdSongPlaylist SET rb_local_deleted=1 WHERE PlaylistID='b' AND TrackNo=2`);
    const updated = await sync();
    assert.equal(updated.changed, true);
    assert.equal(updated.updated, 0);
    assert.deepEqual({ ...playlist.get() }, { id, parent_id: null, name: 'Set neu' });
    assert.equal(local.prepare('SELECT count(*) n FROM playlist_tracks').get()?.n, 2);
    assert.equal((await sync()).changed, false);
  } finally { local.close(); }
});

test('sync adds the lyrics link table to older imports and retains one link per track', async t => {
  const { db, target, sync } = await syncFixture(t);
  const local = new DatabaseSync(target);
  try {
    local.exec('PRAGMA foreign_keys=ON; DROP TABLE track_lyrics_links');
    assert.equal((await sync()).changed, true);
    const track = local.prepare("SELECT id FROM tracks WHERE source_track_id='5'").get()!;
    const link = local.prepare('INSERT INTO track_lyrics_links(track_id,lrclib_id) VALUES(?,?)');
    link.run(track.id, 123);
    assert.throws(() => link.run(track.id, 456), /UNIQUE/);
    assert.throws(() => link.run(-1, 456), /FOREIGN KEY/);
    db.exec("UPDATE djmdContent SET Title='Updated title' WHERE ID='5'");
    assert.equal((await sync()).changed, true);
    assert.equal(local.prepare('SELECT lrclib_id FROM track_lyrics_links WHERE track_id=?').get(track.id)?.lrclib_id, 123);
    assert.equal((await sync()).changed, false);
  } finally { local.close(); }
});

test('sync is byte-stable, tracks metadata changes and preserves unrelated asset references', async t => {
  const { root, db, target, sync } = await syncFixture(t);
  const original = readFileSync(target);
  assert.equal((await sync()).changed, false);
  assert.equal(checkLibrary(target, root).filesChecked, 8);
  assert.deepEqual(readFileSync(target), original);
  db.exec("UPDATE djmdContent SET Title='Updated',BPM=12300,ArtistID='1' WHERE ID='6'");
  const change = await sync();
  assert.equal(change.updated, 1);
  assert.equal(change.importedFiles, 0);
  assert.equal((await sync()).changed, false);
  const local = new DatabaseSync(target, { readOnly: true });
  try {
    assert.equal(local.prepare("SELECT artist FROM v_library_tracks WHERE title='Updated'").get()?.artist, 'Example');
    assert.equal(local.prepare('SELECT count(*) n FROM source_files').get()?.n, 8);
    assert.equal(local.prepare("SELECT count(*) n FROM validation_issues WHERE component='metadata' AND resolved_at IS NOT NULL").get()?.n, 2);
    assert.equal(local.prepare('SELECT count(*) n FROM import_runs').get()?.n, 4);
  } finally { local.close(); }
});

test('same-length changes, replacement covers, removal and reactivation keep stable IDs', async t => {
  const { root, target, db, sync } = await syncFixture(t);
  const path = join(root, '5.2EX');
  const bytes = readFileSync(path);
  bytes[bytes.length - 1] ^= 1;
  writeFileSync(path, bytes);
  assert.throws(() => checkLibrary(target, root), /Changed source/);
  assert.equal((await sync()).importedFiles, 1);
  assert.equal((await sync()).changed, false);
  const jpeg = await sharp({ create: { width: 3, height: 2, channels: 3, background: 'red' } }).jpeg().toBuffer();
  writeFileSync(join(root, '5.jpg'), jpeg);
  assert.equal((await sync()).importedFiles, 1);
  db.exec("UPDATE djmdContent SET rb_local_deleted=1 WHERE ID='5'");
  assert.equal((await sync()).inactive, 1);
  assert.equal(checkLibrary(target, root).active, 1);
  db.exec("UPDATE djmdContent SET rb_local_deleted=0 WHERE ID='5'");
  assert.equal((await sync()).updated, 1);
  db.exec("UPDATE djmdContent SET ImagePath=NULL WHERE ID='6'; DELETE FROM contentFile WHERE Path='/6.jpg'");
  assert.equal((await sync()).updated, 1);
  assert.equal(checkLibrary(target, root).covers, 1);
  const local = new DatabaseSync(target, { readOnly: true });
  try {
    assert.equal(local.prepare("SELECT id FROM tracks WHERE source_track_id='5'").get()?.id, 1);
    assert.equal(local.prepare("SELECT count(*) n FROM source_files WHERE status='superseded'").get()?.n, 3);
    assert.equal(local.prepare('SELECT count(*) n FROM artwork').get()?.n, 2);
  } finally { local.close(); }
});

test('sync adds a new identity, loads all analyses and resolves dependent quality flags', async t => {
  const { root, target, db, sync } = await syncFixture(t);
  db.exec("UPDATE djmdContent SET rb_local_deleted=0, AnalysisDataPath='/7.DAT' WHERE ID='7'");
  for (const ext of ['DAT','EXT','2EX']) {
    writeFileSync(join(root,'7.'+ext), readFileSync(join(root,'5.'+ext)));
    db.prepare("INSERT INTO contentFile VALUES('7',?,NULL,NULL,0)").run('/7.'+ext);
  }
  const result = await sync();
  assert.equal(result.added, 1);
  assert.equal(result.importedFiles, 3);
  assert.equal(checkLibrary(target, root).waveforms, 21);
  const ext = readFileSync(join(root,'7.EXT'));
  ext.writeUInt16BE(42, 38);
  writeFileSync(join(root,'7.EXT'), ext);
  assert.equal((await sync()).importedFiles, 1);
  const local = new DatabaseSync(target, { readOnly: true });
  try {
    assert.equal(local.prepare("SELECT count(*) n FROM validation_issues WHERE code='PHRASE_END_OUT_OF_RANGE' AND resolved_at IS NULL").get()?.n, 1);
  } finally { local.close(); }
  writeFileSync(join(root,'7.EXT'), readFileSync(join(root,'5.EXT')));
  assert.equal((await sync()).warnings, result.warnings);
  assert.equal((await sync()).changed, false);
});

test('sync rolls back staged changes on corrupt inputs, conflicting identities and empty sources', async t => {
  const { root, target, db, sync } = await syncFixture(t);
  const original = readFileSync(target);
  db.exec("UPDATE djmdContent SET MasterDBID='99'");
  await assert.rejects(sync(), /unrelated/);
  db.exec("UPDATE djmdContent SET MasterDBID='17',UUID='other'");
  await assert.rejects(sync(), /identity/);
  db.exec("UPDATE djmdContent SET UUID=NULL,rb_local_deleted=1");
  await assert.rejects(sync(), /Empty/);
  db.exec("UPDATE djmdContent SET rb_local_deleted=0,Title='Changed' WHERE ID IN ('5','6')");
  writeFileSync(join(root, '6.EXT'), 'corrupt');
  await assert.rejects(sync(), /Invalid ANLZ/);
  assert.deepEqual(readFileSync(target), original);
});

test('read-only check detects damaged payloads even when row counts and byte lengths still match', async t => {
  const { root, target } = await syncFixture(t);
  const local = new DatabaseSync(target);
  try {
    local.exec("UPDATE waveforms SET data=zeroblob(length(data)) WHERE type='PWV7'");
    assert.throws(() => checkLibrary(target, root), /Waveform mismatch/);
    local.exec("DELETE FROM waveforms WHERE type='PWV7'");
    assert.throws(() => checkLibrary(target), /coverage/);
  } finally { local.close(); }
});

test('shared metadata renames and withdrawn credits are reflected without media writes', async t => {
  const { target, db, sync } = await syncFixture(t);
  db.exec("UPDATE djmdArtist SET Name='Changed artist'; UPDATE djmdContent SET ComposerID=NULL WHERE ID='5'");
  const change = await sync();
  assert.equal(change.updated, 1);
  assert.equal(change.importedFiles, 0);
  assert.equal((await sync()).changed, false);
  const local = new DatabaseSync(target, { readOnly: true });
  try {
    assert.equal(local.prepare("SELECT artist FROM v_library_tracks WHERE source_track_id='5'").get()?.artist, 'Changed artist');
    assert.equal(local.prepare("SELECT count(*) n FROM track_artists WHERE role='composer'").get()?.n, 0);
  } finally { local.close(); }
});

test('lighting links preserve ID-specific evidence and never guess a bank from metadata', async t => {
  const { root, target, db, sync } = await syncFixture(t);
  const source = join(root, 'lighting.sqlite');
  new LightingDatabase(source).close();
  const cache = new DatabaseSync(source);
  const library = new DatabaseSync(target);
  t.after(() => { cache.close(); library.close(); });
  const track = library.prepare(`SELECT t.*,s.phrase_sha256 FROM v_library_tracks t
    JOIN song_structures s ON s.track_id=t.id`).get()!;
  cache.exec(`CREATE TABLE rb_content(id,master_db_id,song_id,macro_pattern_id);
    INSERT INTO rb_content VALUES(9,17,25,11),(10,17,26,11);
    CREATE TABLE rb_macro_pattern(id,energy,pattern);
    INSERT INTO rb_macro_pattern VALUES(11,2,7);
    CREATE TABLE rb_phrase_data(content_id,phrase_num,macro_id,initial_macro_id);
    CREATE TABLE rb_macro(id,name);`);
  for (const role of ['user','macros']) cache.prepare("INSERT INTO source_snapshot VALUES(?,'',?,1,'',NULL)")
    .run(role, 'a'.repeat(64));
  for (const song of [25,26]) cache.prepare("INSERT INTO track_identity VALUES(17,?,?,?,?,?, '')")
    .run(song, track.title, track.artist, track.duration_ms, track.phrase_sha256);
  const before = readFileSync(source);
  const link = () => linkLighting(target, source);
  assert.deepEqual(link(), { changed: true, active: 2, linked: 1, ambiguousWithoutIds: 1, unmatched: 1, unavailable: 0 });
  const bank = () => library.prepare('SELECT bank FROM v_track_lighting').get()?.bank;
  assert.equal(bank(), 'club-1');
  const playback = openPlaybackLibrary(target);
  t.after(() => playback.close());
  const identity = { title: String(track.title), artist: String(track.artist), durationMs: Number(track.duration_ms),
    phrases: [{ startBeat: 1, beats: 2, kind: 'verse-1b' }] };
  assert.ok([...playback.lyricsTracks()].some(entry => entry.title === identity.title &&
    entry.artist === identity.artist && entry.album === 'Album' && entry.duration === identity.durationMs));
  assert.equal(playback.findLyricsArtist(identity.title, identity.durationMs + 1000), identity.artist);
  assert.equal(playback.findLyricsArtist(identity.title, identity.durationMs + 1001), undefined);
  assert.equal(playback.findLyricsArtist(`${identity.title} (Live)`, identity.durationMs), undefined);
  const lyricsAudio = join(root, 'lyrics-test.mp3');
  library.prepare('UPDATE audio_properties SET file_path=? WHERE track_id=?').run(lyricsAudio, track.id);
  assert.equal(playback.findLyricsAudio(identity.title, identity.artist, identity.durationMs + 1000, 'Album'), lyricsAudio);
  assert.equal(playback.findLyricsAudio(identity.title, identity.artist, identity.durationMs, 'Other'), undefined);
  const assets = playback.resolve(identity);
  assert.equal(assets?.cachedBank, undefined); // Duplicate cache fingerprint, unique active library track.
  assert.equal(assets?.library.album, 'Album');
  assert.equal(assets?.library.tempo, 125.5);
  assert.equal(assets?.library.keyName, 'Am');
  assert.deepEqual(assets?.library.waveform?.heights, [1]);
  assert.ok(assets?.library.jpg);
  assert.equal(assets?.library.spectrum?.levels.length, 1);
  const osc = { title: identity.title, artist: identity.artist, album: 'Album', duration_ms: identity.durationMs, base_bpm: 125.5 };
  assert.deepEqual(playback.resolveOsc(osc), assets?.library.spectrum);
  const missing = { ...osc, artist: null, album: null, song_key: 1 };
  assert.deepEqual(playback.identifyOsc(missing), {
    grade: 'supplemented', spectrum: assets?.library.spectrum, grid: [{ ms: 0, barBeat: 1 }, { ms: 500, barBeat: 2 }]
  });
  assert.deepEqual(playback.identifyOsc({ ...missing, song_key: 0 }), { grade: 'incomplete', spectrum: undefined });
  assert.equal(playback.resolveOsc({ ...missing, song_key: null }), undefined);
  const normalized = { ...osc, base_bpm: 62.75, song_key: 1 };
  assert.equal(playback.resolveOsc(normalized), undefined);
  assert.equal(playback.identifyOsc(normalized).grade, 'review');
  assert.deepEqual(playback.identifyOsc(normalized).candidate?.spectrum, assets?.library.spectrum);
  assert.equal(playback.identifyOsc({ ...normalized, song_key: 0 }).candidate, undefined);
  const bytes = library.prepare('SELECT data FROM beatgrids WHERE track_id=?').get(track.id)!.data;
  library.prepare('UPDATE beatgrids SET data=zeroblob(length(data)) WHERE track_id=?').run(track.id);
  assert.deepEqual(playback.identifyOsc(missing), { grade: 'supplemented', spectrum: assets?.library.spectrum });
  library.prepare('UPDATE beatgrids SET data=? WHERE track_id=?').run(bytes, track.id);
  assert.equal(playback.resolveOsc({ ...osc, album: 'Other' }), undefined);
  assert.equal(playback.resolveOsc({ ...osc, base_bpm: 126 }), undefined);
  assert.equal(playback.resolve({ ...identity, durationMs: identity.durationMs + 1 }), null);
  assert.equal(playback.resolve({ ...identity, phrases: [{ ...identity.phrases[0], beats: 3 }] }), null);
  assert.equal(playback.resolve({ ...identity, artist: 'Other' }), null);
  const first = readFileSync(target);
  assert.equal(link().changed, false);
  assert.deepEqual(readFileSync(target), first);
  assert.deepEqual(readFileSync(source), before);
  cache.exec("DELETE FROM source_snapshot WHERE role='user'");
  assert.throws(link, /provenance/);
  assert.deepEqual(readFileSync(target), first);
  cache.prepare("INSERT INTO source_snapshot VALUES('user','',?,1,'',NULL)").run('b'.repeat(64));
  cache.exec('UPDATE rb_macro_pattern SET pattern=1');
  assert.equal(link().changed, true);
  assert.equal(bank(), 'cool');
  cache.exec('DELETE FROM track_identity WHERE song_id=26');
  link();
  assert.equal(playback.resolve(identity)?.cachedBank?.bank, 'cool');
  library.exec(`SAVEPOINT duplicate;
    UPDATE tracks SET title=(SELECT title FROM tracks WHERE master_song_id='25'),duration_ms=123000 WHERE master_song_id='26';
    INSERT INTO track_artists SELECT (SELECT id FROM tracks WHERE master_song_id='26'),artist_id,role,position
      FROM track_artists WHERE role='artist';
    INSERT INTO song_structures SELECT (SELECT id FROM tracks WHERE master_song_id='26'),
      mood,lighting_bank,phrase_count,end_beat,phrase_sha256,source_file_id FROM song_structures; RELEASE duplicate;`);
  assert.equal(playback.findLyricsArtist(identity.title, identity.durationMs), identity.artist);
  assert.equal(playback.findLyricsAudio(identity.title, identity.artist, identity.durationMs, 'Album'), undefined);
  assert.equal(playback.resolve(identity), null);
  assert.equal(playback.resolveOsc(osc), undefined);
  assert.deepEqual(playback.identifyOsc(missing), { grade: 'ambiguous', spectrum: undefined });
  library.exec(`DELETE FROM song_structures WHERE track_id=(SELECT id FROM tracks WHERE master_song_id='26');
    DELETE FROM track_artists WHERE track_id=(SELECT id FROM tracks WHERE master_song_id='26')`);
  assert.equal(playback.findLyricsArtist(identity.title, identity.durationMs), undefined);
  library.exec("UPDATE tracks SET title='Other',duration_ms=12000 WHERE master_song_id='26'");
  db.exec("UPDATE djmdContent SET Title='Changed' WHERE ID='5'");
  await sync();
  assert.equal(bank(), undefined);
  assert.equal(playback.resolve(identity), null);
  assert.equal(link().linked, 0);
  db.exec("UPDATE djmdContent SET Title='Über ''Test''' WHERE ID='5'");
  await sync();
  cache.exec("UPDATE track_identity SET phrase_sha256='wrong' WHERE song_id=25");
  assert.equal(link().linked, 0);
  cache.prepare('UPDATE track_identity SET phrase_sha256=?').run(track.phrase_sha256);
  cache.exec('INSERT INTO rb_content VALUES(12,17,25,11)');
  assert.equal(link().unavailable, 1);
  assert.equal(bank(), undefined);
});
