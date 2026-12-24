import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ProdjTrackCache } from './prodj-track-cache';
import { deckBpm } from '../domain/deck';
import { sessionLogger } from './prodj-session-log';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import test from 'node:test';
import alphatheta, { type CDJStatus } from 'alphatheta-connect';
import { ProDjLinkSession } from '../application/session';
import type { ProDjLinkEvent } from '../domain/events';
import { decodeProdjBeat, ProdjDeckEvents, type TrackAssets } from './prodj-deck-events';
import { separateSongStructure } from './prodj-extended-analysis';
import { createTrackLookup, waveformPeaks } from './prodj-track-assets';

const status: CDJStatus.State = { deviceId: 1, trackId: 7, trackDeviceId: 1,
  trackSlot: alphatheta.MediaSlot.SD, trackType: alphatheta.TrackType.RB,
  playState: alphatheta.CDJStatus.PlayState.Playing, isOnAir: true, isSync: false, isBpmSync: false,
  isMaster: true, isEmergencyMode: false, trackBPM: 120, effectivePitch: 0, sliderPitch: 0,
  beatInMeasure: 4, beatsUntilCue: null, beat: 4, deviceType: 31, packetNum: 1 };

function fixture(lookup: (input: CDJStatus.State) => Promise<TrackAssets | null> = async () => null) {
  const session = new ProDjLinkSession();
  const events: ProDjLinkEvent[] = [];
  const source = new ProdjDeckEvents(event => { session.applyRaw(event); events.push(event); }, lookup);
  return { source, events, deck: () => session.snapshot().decks.find(deck => deck.player === 1)! };
}

test('correlates the beat impulse with the following status without advancing an unknown track beat', () => {
  const { source, deck } = fixture();
  source.status(status, 100);
  const packet = Buffer.alloc(96);
  packet.write('Qspt1WmJOL');
  packet[0x0a] = 0x28;
  packet[0x21] = 1;
  packet.writeUIntBE(0x100000, 0x55, 3);
  packet.writeUInt16BE(12000, 0x5a);
  packet[0x5c] = 1;
  const beat = decodeProdjBeat(packet)!;
  assert.deepEqual(beat, { player: 1, withinBar: 1, tempo: 120 });
  source.beat(beat, 110);
  assert.equal(deck().beat, null);
  source.status({ ...status, beatInMeasure: 1, beat: 5 }, 180);
  assert.equal(deck().beat?.beatWithinBar, 1);
  assert.equal(deck().beat?.trackBeat, 5);
  source.beat({ ...beat, withinBar: 2 }, 600);
  source.tick(780);
  assert.equal(deck().beat?.beatWithinBar, 2);
  assert.equal(deck().beat?.trackBeat, null);
  source.status({ ...status, beatInMeasure: 4, beat: 9 }, 820);
  source.beat({ ...beat, withinBar: 1 }, 830);
  source.status({ ...status, trackId: 8, beatInMeasure: 1, beat: 1 }, 850);
  assert.equal(deck().track?.source.id, 8);
  assert.equal(deck().beat, null);
});

test('discards late assets and uses the matching grid for a reported backward beat change', async () => {
  let finishOld!: (assets: TrackAssets) => void;
  const old = new Promise<TrackAssets>(resolve => { finishOld = resolve; });
  const matching: TrackAssets = { metadata: { title: 'Current', cues: [] }, grid: [
    { offset: 100, bpm: 120, count: 1 }, { offset: 600, bpm: 120, count: 2 }
  ] };
  const { source, events, deck } = fixture(input => input.trackId === 7 ? old : Promise.resolve(matching));
  const now = Date.now();
  source.status(status, now);
  source.status({ ...status, trackId: 8, beat: 2, beatInMeasure: 2 }, now + 1);
  source.status({ ...status, trackId: 8, beat: 2, beatInMeasure: 2 }, now + 2);
  finishOld({ metadata: { title: 'Old', cues: [] }, grid: null, jpg: 'stale' });
  await setImmediate();
  assert.equal(deck().track?.title, 'Current');
  assert.equal(deck().track?.source.slot, 'SD_SLOT');
  assert.equal(deck().positionMs, 600);
  assert.equal(events.some(event => event.type === 'art'), false);
  source.status({ ...status, trackId: 8, beat: 1, beatInMeasure: 1 }, Date.now() + 2);
  assert.equal(deck().positionMs, 100);
  source.tick(Date.now() + 5100);
  assert.equal(deck().positionMs, null);
  assert.equal(deck().track, null);
  assert.equal(source.statuses().length, 0);
});

test('converts 150 waveform frames per second to the existing peak envelope', () => {
  const frames = Array.from({ length: 16 }, (_, height) => ({ height, color: [0, 0, 0] as [number, number, number] }));
  assert.deepEqual(waveformPeaks(frames), { sampleMs: 50, heights: [7, 14, 15] });
  assert.equal(waveformPeaks([]), undefined);
});

test('reads nested XDJ-XZ song structure and retains the other EXT tags for the library parser', () => {
  const phrase = Buffer.alloc(32 + 2 * 24);
  phrase.write('PSSI');
  phrase.writeUInt32BE(32, 4);
  phrase.writeUInt32BE(phrase.length, 8);
  phrase.writeUInt32BE(24, 12);
  phrase.writeUInt16BE(2, 16);
  phrase.writeUInt16BE(2, 18);
  phrase.writeUInt16BE(17, 26);
  phrase[30] = 4;
  phrase.writeUInt16BE(1, 34);
  phrase.writeUInt16BE(1, 36);
  phrase.writeUInt16BE(9, 58);
  phrase.writeUInt16BE(9, 60);
  const waveform = Buffer.alloc(24);
  waveform.write('PWV5');
  waveform.writeUInt32BE(24, 4);
  waveform.writeUInt32BE(24, 8);
  const header = Buffer.alloc(28);
  header.write('PMAI');
  header.writeUInt32BE(28, 4);
  header.writeUInt32BE(header.length + phrase.length + waveform.length, 8);
  const input = Buffer.concat([header, waveform, phrase]);
  const { remainder, structure } = separateSongStructure(input);
  assert.deepEqual(structure, { mood: 'mid', bank: 'subtle', phrases: [
    { startBeat: 1, beats: 8, kind: 'intro' }, { startBeat: 9, beats: 8, kind: 'chorus' }
  ] });
  assert.equal(remainder.readUInt32BE(8), remainder.length);
  assert.deepEqual(remainder.subarray(28), waveform);
  assert.equal(separateSongStructure(input.subarray(0, -1)).structure, undefined);
});

test('retries missing metadata on fresh status and fills the current position', async () => {
  let calls = 0;
  const { source, deck } = fixture(async () => ++calls === 1 ? null : {
    metadata: { title: 'Recovered', cues: [] }, grid: [{ offset: 320, bpm: 120, count: 1 }]
  });
  source.status(status, 100);
  await setImmediate();
  assert.equal(deck().track?.source.id, 7);
  source.status(status, 2000);
  assert.equal(calls, 1);
  source.status({ ...status, beat: 1 }, 2100);
  await setImmediate();
  assert.equal(deck().track?.title, 'Recovered');
  assert.equal(deck().positionMs, 320);
  source.status(status, 3000);
  assert.equal(calls, 2);
});

test('limits failed lookups per track and resets on track change', async () => {
  let calls = 0;
  const { source } = fixture(async () => { calls++; throw new Error('offline'); });
  for (let ms = 100; ms < 15000; ms += 500) {
    source.status(status, ms);
    await setImmediate();
  }
  assert.equal(calls, 3);
  source.status({ ...status, trackId: 8 }, 15000);
  source.status({ ...status, trackId: 8 }, 15100);
  await setImmediate();
  assert.equal(calls, 4);
});

test('publishes metadata and position before extras and drops late artwork after a track change', async () => {
  let finish!: (data: { jpg: string }) => void;
  const extras = new Promise<{ jpg: string }>(resolve => { finish = resolve; });
  const { source, events, deck } = fixture(async input => ({
    metadata: { title: String(input.trackId), cues: [] },
    grid: [{ offset: 210, bpm: 120, count: 1 }],
    extras: input.trackId === 7 ? () => extras : undefined
  }));
  const now = Date.now();
  source.status({ ...status, beat: 1 }, now);
  await setImmediate();
  assert.equal(deck().track?.title, '7');
  assert.equal(deck().positionMs, 210);
  source.status({ ...status, trackId: 8 }, now + 100);
  source.status({ ...status, trackId: 8 }, now + 101);
  finish({ jpg: 'late' });
  await setImmediate();
  assert.equal(events.some(e => e.type === 'art'), false);
  assert.equal(deck().track?.title, '8');
});

test('slow first query stays single even when the other deck has metadata', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const same of [true, false]) {
    let calls = 0;
    let finish!: (data: TrackAssets) => void;
    const slow = new Promise<TrackAssets>(resolve => { finish = resolve; });
    const { source, deck } = fixture(async input => {
      if (input.deviceId === 1 && ++calls === 1) return slow;
      return { metadata: { title: 'Fast', cues: [] }, grid: null };
    });
    const now = Date.now();
    source.status(status, now);
    source.status({ ...status, deviceId: 2, trackDeviceId: same ? 1 : 2, trackId: 8 }, now);
    await setImmediate();
    source.status(status, now + 7900);
    t.mock.timers.tick(7999);
    assert.equal(calls, 1);
    t.mock.timers.tick(1);
    await setImmediate();
    assert.equal(calls, 1);
    finish({ metadata: { title: 'Slow', cues: [] }, grid: null });
    await setImmediate();
    assert.equal(deck().track?.title, 'Slow');
  }
});

test('both decks query immediately after a single startup in either order, including reconnect', async () => {
  let reads = 0;
  let ready!: () => void;
  const network = {
    get startupReady() {
      reads++;
      // Like the XDJ adapter, only the most recent resolver survives.
      return new Promise<void>(resolve => { ready = resolve; });
    }
  };
  for (const order of [[1, 2], [2, 1]]) {
    const before = reads;
    const queries: number[] = [];
    const lookup = createTrackLookup(network, async input => {
      queries.push(input.deviceId);
      return { metadata: { title: String(input.trackId), cues: [] }, grid: null };
    });
    const { source, events } = fixture(lookup);
    const now = Date.now();
    for (const deviceId of order) source.status({ ...status, deviceId, trackId: deviceId + 10 }, now);
    await setImmediate();
    assert.deepEqual(queries, []);
    assert.equal(reads, before + 1);
    ready();
    await setImmediate();
    assert.deepEqual(queries, order);
    assert.deepEqual(events.flatMap(e => e.type === 'track' && e.payload.title ? [e.payload.title] : []),
      order.map(id => String(id + 10)));
    source.status({ ...status, trackId: 99 }, now + 100);
    source.status({ ...status, trackId: 99 }, now + 101);
    await setImmediate();
    assert.deepEqual(queries, [...order, 1]);
    assert.equal(reads, before + 1);
  }
});

test('Loading for the same source preserves one pending read, genuine unload clears the track', async () => {
  let calls = 0;
  const { source, events, deck } = fixture(async () => {
    calls++;
    return { metadata: { title: 'Test', cues: [] }, grid: null };
  });
  const now = Date.now();
  source.status(status, now);
  for (const n of [1, 3]) {
    source.status({ ...status, playState: alphatheta.CDJStatus.PlayState.Loading }, now + n);
    source.status(status, now + n + 1);
  }
  await setImmediate();
  assert.equal(calls, 1);
  assert.equal(deck().track?.title, 'Test');
  assert.equal(events.filter(e => e.type === 'track').length, 2);
  source.status({ ...status, trackId: 0 }, now + 100);
  assert.equal(deck().track, null);
});

const owner = { id: 1, macAddr: Uint8Array.of(1, 2, 3, 4, 5, 6) };
const media = { deviceId: 1, slot: status.trackSlot, name: 'Test', createdDate: new Date(1700000000000),
  totalBytes: 10000n, freeBytes: 5000n, trackCount: 20, playlistCount: 2, color: 0,
  tracksType: status.trackType, hasSettings: true };
const sample: TrackAssets = { metadata: { title: 'Test', artist: 'Band', tempo: 120, cues: [] },
  grid: [{ offset: 100, count: 1, bpm: 120 }] };

test('SQLite persists shared reads across restart, checks media and base BPM, ignores live pitch', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'prodj-cache-'));
  const path = join(dir, 'tracks.sqlite');
  let cache = new ProdjTrackCache(path);
  t.after(() => { cache.close(); rmSync(dir, { recursive: true }); });
  let calls = 0, extras = 0;
  const read = async (): Promise<TrackAssets> => {
    calls++;
    return { ...sample, extras: async () => {
      extras++;
      return { jpg: 'abc', waveform: { sampleMs: 50, heights: [1] },
        structure: { mood: 'low', bank: 'hot', phrases: [] } };
    } };
  };
  const probe = async () => media;
  const results = await Promise.all([1, 2].map(deviceId => cache.lookup({ ...status, deviceId }, owner, probe, read)));
  await Promise.all(results.map(result => result?.extras?.()));
  await setImmediate();
  assert.equal(calls, 1);
  assert.equal(extras, 1);
  cache.close();
  cache = new ProdjTrackCache(path);
  const hit = await cache.lookup({ ...status, effectivePitch: 5 }, owner, probe, read);
  assert.equal(calls, 1);
  assert.equal(hit?.metadata.title, 'Test');
  assert.equal(hit?.grid?.[0].offset, 100);
  assert.equal(hit?.jpg, 'abc');
  assert.deepEqual(hit?.waveform?.heights, [1]);
  assert.equal(hit?.structure?.bank, 'hot');
  const miss = async () => null;
  assert.equal(await cache.lookup(status, owner, async () => ({ ...media, freeBytes: 4000n }), miss), null);
  assert.equal(await cache.lookup({ ...status, trackBPM: 125 }, owner, probe, miss), null);
  assert.equal(await cache.lookup(status, owner, async () => { throw Error('timeout'); }, miss), null);
  assert.equal(await cache.lookup(status, owner, async () => ({ ...media, slot: alphatheta.MediaSlot.USB }), miss), null);
});

test('a medium changed during transfer cannot populate the original cache entry', async t => {
  const cache = new ProdjTrackCache(':memory:');
  t.after(() => cache.close());
  let probes = 0;
  await cache.lookup(status, owner, async () => ++probes === 1 ? media : { ...media, name: 'Other' }, async () => sample);
  await setImmediate();
  assert.equal(probes, 2);
  assert.equal(await cache.lookup(status, owner, async () => media, async () => null), null);
});

test('session log reflects accepted metadata and playback changes without repeating each beat', async () => {
  const lines: string[] = [];
  const log = sessionLogger(line => lines.push(line));
  const session = new ProDjLinkSession();
  const source = new ProdjDeckEvents(event => log(session.applyRaw(event)), async () => sample);
  const now = Date.now();
  source.status(status, now);
  await setImmediate();
  const count = lines.length;
  source.status({ ...status, beat: 5, beatInMeasure: 1 }, now + 100);
  assert.equal(lines.length, count);
  assert.ok(lines.some(line => line.includes('Metadaten empfangen · Band – Test')));
  assert.ok(lines.some(line => line.includes('Playing · Master · 120.00 BPM')));
  source.status({ ...status, playState: alphatheta.CDJStatus.PlayState.Paused }, now + 200);
  assert.match(lines.at(-1)!, /Paused/);
  source.status({ ...status, trackId: 0 }, now + 300);
  assert.match(lines.at(-1)!, /Track entladen/);
});

test('XDJ track change with stale Ended and Loading packets only queries the confirmed BPM', async () => {
  const reads: [number, number | null][] = [];
  const { source, events, deck } = fixture(async input => {
    reads.push([input.trackId, input.trackBPM]);
    return { metadata: { title: String(input.trackId), tempo: input.trackBPM, cues: [] }, grid: null };
  });
  const now = Date.now();
  const old = { ...status, trackBPM: 123.02, effectivePitch: 0.5 };
  source.status(old, now);
  await setImmediate();
  const next = { ...old, trackId: 8, playState: alphatheta.CDJStatus.PlayState.Ended };
  source.status(next, now + 100);
  source.status(next, now + 200);
  source.status({ ...next, trackBPM: null, playState: alphatheta.CDJStatus.PlayState.Loading }, now + 300);
  assert.equal(deckBpm(deck()), null);
  assert.equal(deck().track?.tempo, null);
  assert.deepEqual(reads, [[7, 123.02]]);
  source.status({ ...old, trackId: 8, trackBPM: 120.49 }, now + 500);
  await setImmediate();
  assert.deepEqual(reads, [[7, 123.02], [8, 120.49]]);
  assert.equal(deck().track?.tempo, 120.49);
  assert.equal(deckBpm(deck())?.toFixed(2), '121.09');
  assert.ok(!events.some(e => e.type === 'track' && e.payload.source?.id === 8 && e.payload.tempo === 123.02));
});

test('same BPM on two tracks is accepted on confirmation, a stuck transition queries without a BPM hint', async () => {
  const bpms: (number | null)[] = [];
  const { source, deck } = fixture(async input => { bpms.push(input.trackBPM); return sample; });
  const now = Date.now();
  source.status(status, now);
  await setImmediate();
  const next = { ...status, trackId: 8 };
  source.status(next, now + 100);
  assert.deepEqual(bpms, [120]);
  source.status(next, now + 200);
  await setImmediate();
  const ended = { ...next, trackId: 9, playState: alphatheta.CDJStatus.PlayState.Ended };
  source.status(ended, now + 300);
  source.status(ended, now + 1800);
  await setImmediate();
  source.status(ended, now + 1900);
  assert.equal(deck().liveBpm, null);
  source.status({ ...ended, trackBPM: 132, effectivePitch: 0.5 }, now + 2000);
  assert.equal(deckBpm(deck())?.toFixed(2), '132.66');
  assert.deepEqual(bpms, [120, 120, null]);
});

test('ended deck uses pitched live BPM in both the GUI helper and log, with beat and metadata fallback', async () => {
  const session = new ProDjLinkSession();
  const lines: string[] = [];
  const log = sessionLogger(line => lines.push(line));
  const source = new ProdjDeckEvents(e => log(session.applyRaw(e)), async () => ({
    metadata: { title: 'Test', tempo: 153.37, cues: [] }, grid: null
  }));
  source.status({ ...status, isMaster: false, trackBPM: 153.37, effectivePitch: -2.5,
    playState: alphatheta.CDJStatus.PlayState.Ended }, Date.now());
  await setImmediate();
  const deck = session.snapshot().decks[0];
  assert.equal(deckBpm(deck)?.toFixed(2), '149.54');
  assert.deepEqual(lines.filter(line => line.includes('Ended')), ['[Pro DJ Link] Player 1 · Track 7 · Ended · 149.54 BPM']);
  assert.equal(deckBpm({ ...deck, liveBpm: null }), 153.37);
  source.beat({ player: 1, withinBar: 4, tempo: 140 }, Date.now());
  assert.equal(deckBpm({ ...session.snapshot().decks[0], liveBpm: null }), 140);
});
