import { ProDjLinkSession } from '../application/session';
import { lightingFrame } from './lighting';
import test from 'node:test';
import assert from 'node:assert/strict';
import { bandsAt, frequencyGain, playingBands, spectrumFromPwv7, spectrumWindow } from './frequency';

test('PWV7 decodes mid, high, bass into bounded RMS envelopes at 20 Hz', () => {
  assert.equal(spectrumFromPwv7(new Uint8Array(2)), undefined);
  const raw = new Uint8Array(450);
  raw.set([127, 0, 0]);
  for (let i = 0; i < 8; i++) raw[3 * i + 2] = 127;
  const spectrum = spectrumFromPwv7(raw)!;
  assert.equal(spectrum.levels.length, 20);
  const window = spectrumWindow(spectrum, 0);
  assert.deepEqual(bandsAt(window, 0), { bass: 0.6, mid: 54 / 255, high: 0 });
  assert.equal(bandsAt(window, 50)?.bass, 122 / 255);
  assert.equal(bandsAt(window, 1000), null);
  assert.equal(spectrumFromPwv7(Uint8Array.of(0, 255, 0))?.levels[0], 255);
});

test('windows follow position and pitch, freeze on pause and expire outside the data', () => {
  const spectrum = { sampleMs: 50 as const, levels: Array.from({ length: 100 }, (_, i) => i) };
  const window = spectrumWindow(spectrum, 510)!;
  assert.equal(window.levels.length, 30);
  const playing = { ...window, positionMs: 510, at: 100, rate: 1.5, playing: true };
  assert.equal(playingBands(playing, 200)?.high, 13 / 255);
  assert.equal(playingBands({ ...playing, playing: false }, 200)?.high, 10 / 255);
  assert.equal(playingBands(playing, 1100), null);
  assert.equal(bandsAt(window, 100), null);
  assert.equal(spectrumWindow(spectrum, 5000), undefined);
});

test('bass follows the inner pulse, mids the front wash and highs the back truss', () => {
  const bass = { bass: 1, mid: 0, high: 0 };
  const mid = { bass: 0, mid: 1, high: 0 };
  const high = { bass: 0, mid: 0, high: 1 };
  assert.ok(frequencyGain(bass, false, 3, 0) > frequencyGain(mid, false, 3, 0));
  assert.ok(frequencyGain(mid, false, 3, 0.5) > frequencyGain(bass, false, 3, 0.5));
  assert.ok(frequencyGain(mid, false, 0, 0) > frequencyGain(high, false, 0, 0));
  assert.ok(frequencyGain(high, true, 0, 0) > frequencyGain(mid, true, 0, 0));
  assert.equal(frequencyGain(null, true, 0, 0), 1);
  assert.equal(frequencyGain({ bass: 0, mid: 0, high: 0 }, false, 0, 0), 0.65);
  assert.equal(frequencyGain({ bass: 1, mid: 1, high: 1 }, true, 0, 0), 1);
});

test('a matched Pro DJ Link structure drives lighting until the source changes', () => {
  const session = new ProDjLinkSession();
  const source = { player: 1, id: 1, slot: 'USB_SLOT' };
  const emit = (type: string, ms: number, payload: object) =>
    session.applyRaw({ type, version: 2, ms, payload: { player: 1, ...payload } });
  emit('track', 10, { source, title: 'Title', cues: [] });
  emit('structure', 20, { source, mood: 'mid', bank: 'default', phrases: [{ startBeat: 1, beats: 8, kind: 'chorus' }],
    library: { spectrum: { sampleMs: 50, levels: Array(100).fill(0xff0000) } } });
  emit('master', 30, { bpm: 120, tempo: 120, synced: null, bpmOnlySynced: null, pitchPercent: null,
    beatWithinBar: 1, handoff: null });
  emit('position', 40, { source, positionMs: 0, playbackStatus: 'playing' });
  const scene = emit('beat', 40, { beatWithinBar: 1, trackBeat: 1, tempo: 120 }).lighting;
  assert.equal(scene.spectrum?.levels[0], 0xff0000);
  const frame = lightingFrame(scene, 180);
  const baseline = lightingFrame({ ...scene, spectrum: undefined }, 180);
  assert.ok(frame.spots.some((spot, i) => spot.intensity < baseline.spots[i].intensity));
  assert.equal(emit('track', 200, { source: { ...source, id: 2 }, cues: [] }).lighting.spectrum, undefined);
});
