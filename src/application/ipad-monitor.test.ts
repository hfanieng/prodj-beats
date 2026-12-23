import test from 'node:test';
import assert from 'node:assert/strict';
import { ProDjLinkSession } from './session';
import { ipadOverview, keyMatch, peakStrip } from './ipad-monitor';
import { prepareWaveform } from '../domain/waveform';
import { DmxControl } from './dmx-control';
import { decodeMonitorUniverse } from '../domain/lighting-patch';
import type { LightingOutputStatus } from '../domain/lighting-output-status';

test('iPad packs the entire waveform into 480 peaks, retaining the final sample and silence', () => {
  const samples = new Array(960).fill(0);
  samples[1] = 15;
  samples[959] = 31;
  assert.equal(peakStrip(prepareWaveform(samples, 50)), 'f' + '0'.repeat(478) + 'v');
  assert.equal(peakStrip(null), '');
});

test('iPad key comparison handles enharmonic keys, relative minor, wheel wrap and missing analysis', () => {
  assert.equal(keyMatch('C', '8B'), 'Gleich');
  assert.equal(keyMatch('C', 'Am'), 'Paralleltonart');
  assert.equal(keyMatch('D♭m', 'C#m'), 'Gleich');
  assert.equal(keyMatch('12A', '1A'), 'Benachbart');
  assert.equal(keyMatch('6A', '8B'), 'Entfernt');
  assert.equal(keyMatch('unknown', 'C'), null);
  assert.equal(keyMatch(null, 'C'), null);
});

test('iPad separates beat and time, shows live lamps and clears stale or unloaded tracks', () => {
  const session = new ProDjLinkSession();
  const source = { id: 21, player: 1, slot: 'SD_SLOT' };
  const emit = (type: string, payload: unknown) => session.applyRaw({ type, version: 2, ms: 100, payload });
  emit('track', { player: 1, source, title: 'Test', keyName: '9A', duration: 200000 });
  emit('structure', { player: 1, source, bank: 'hot', mood: 'high', phrases: [
    { startBeat: 1, beats: 32, kind: 'intro' }, { startBeat: 33, beats: 32, kind: 'verse' }
  ] });
  emit('position', { player: 1, source, positionMs: 50000, playbackStatus: 'playing', liveBpm: 120 });
  emit('beat', { player: 1, beatWithinBar: 4, trackBeat: 32, tempo: 120 });
  emit('master', { player: 1, tempo: 120, bpm: 120, pitchPercent: 0, beatWithinBar: 4,
    synced: true, bpmOnlySynced: false, handoff: null });
  emit('onAir', { channels: [1, 2] });
  const frame = new Uint8Array(512);
  frame[0] = 255;
  const output: LightingOutputStatus = { state: 'disabled', address: null, device: 'test', transport: 'art-net',
    universe: 0, lastFrame: null, lastSentMs: null, error: null, sentFrames: 0,
    dmx: { control: new DmxControl().snapshot(), loopback: { failed: false, lastFrame: decodeMonitorUniverse(frame) } } };
  const read = (now = 100) => ipadOverview({ snapshot: session.snapshot(), status: 'live' }, now, 'prodj-link',
    { address: null, phase: 'off' }, output);
  const display = read();
  const song = display.inputs['prodj-link'].decks[0].song!;
  assert.equal(song.key, '9A');
  assert.equal(song.progress, 0.25);
  assert.equal(song.countdown, 1);
  assert.equal(song.phraseBeat, 32);
  assert.equal(song.next, 'verse');
  assert.equal(song.energy, null);
  assert.equal(display.lamps.length, 12);
  assert.equal(display.lamps[0], 'rgb(255,0,0)');
  assert.deepEqual(display.onAir, [1, 2]);
  assert.equal(display.sync, true);
  assert.equal(read(9000).inputs['prodj-link'].decks[0].song, null);
  output.dmx!.loopback.failed = true;
  assert.ok(read().lamps.every(v => v === null));
  emit('beat', { player: 1, beatWithinBar: 1, trackBeat: 33, tempo: 120 });
  assert.equal(read().inputs['prodj-link'].decks[0].song?.countdown, null);
  emit('track', { player: 1, source: null });
  assert.ok(!read().inputs['prodj-link'].decks[0]?.song);
});
