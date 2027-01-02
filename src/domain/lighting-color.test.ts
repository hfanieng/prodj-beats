import assert from 'node:assert/strict';
import test from 'node:test';
import { phrasePalette, phraseColors, lightingBankStyle } from './lighting-color';
import { prepareWaveform, waveformEnergy } from './waveform';
import { ProDjLinkSession } from '../application/session';
import { lightingFrame, lightingProfile } from './lighting';

test('bank default and unknown labels preserve existing looks; known banks remain gentle and bounded', () => {
  for (const phrase of [null, 'intro', 'verse-1', 'chorus', 'break']) {
    for (const bank of [null, 'default', 'unknown', '', 'constructor', 'toString']) {
      assert.deepEqual(phrasePalette(phrase, 0.3, bank), phrasePalette(phrase, 0.3));
      assert.deepEqual(lightingProfile('mid', phrase, bank), lightingProfile('mid', phrase));
    }
    for (const bank of ['cool', 'natural', 'hot', 'subtle', 'warm', 'vivid', 'club-1', 'club-2']) {
      const profile = lightingProfile('mid', phrase, bank), base = lightingProfile('mid', phrase);
      assert.ok(profile.stepBeats >= base.stepBeats && profile.stepBeats <= 8);
      assert.ok(profile.fadeFraction >= base.fadeFraction && profile.fadeFraction <= 0.9);
      assert.ok(profile.pulseStrength <= base.pulseStrength);
      for (const energy of [0, 0.5, 1]) {
        phrasePalette(phrase, energy, bank).forEach(color => assert.ok(color.every(c => c >= 0 && c <= 1)));
      }
    }
  }
  assert.deepEqual(lightingBankStyle(' CLUB_2 '), lightingBankStyle('club-2'));
  assert.notDeepEqual(phrasePalette('chorus', 0.5, 'cool'), phrasePalette('chorus', 0.5, 'warm'));
  assert.ok(lightingProfile('mid', 'chorus', 'subtle').stepBeats > lightingProfile('mid', 'chorus').stepBeats);
});

test('bank changes latch on beat one with continuous color, clear on track changes and ignore foreign structure', () => {
  const session = new ProDjLinkSession(), source = { id: 1, player: 1, slot: 'USB_SLOT' };
  const emit = (type: string, ms: number, payload: unknown) => session.applyRaw({ type, version: 2, ms, payload });
  const structure = (bank: string, identity = source) => ({ player: 1, source: identity, bank, mood: 'mid', phrases: [{ startBeat: 1, beats: 100, kind: 'chorus' }] });
  const beat = (beatWithinBar: number, trackBeat: number, ms: number) => emit('beat', ms, { player: 1, tempo: 120, beatWithinBar, trackBeat });
  emit('track', 0, { player: 1, source });
  emit('master', 1, { player: 1, tempo: 120, bpm: 120, pitchPercent: 0, synced: false, bpmOnlySynced: false, beatWithinBar: 1, handoff: null });
  emit('position', 2, { player: 1, source, positionMs: 0, playbackStatus: 'playing' });
  emit('structure', 3, structure('default'));
  beat(1, 1, 500);
  const before = session.snapshot().lighting;
  emit('structure', 501, structure('subtle'));
  beat(2, 2, 1000); beat(3, 3, 1500);
  assert.deepEqual(session.snapshot().lighting.profile, before.profile);
  assert.deepEqual(session.snapshot().lighting.spots[0]!.color, before.spots[0]!.color);
  const outgoing = session.snapshot().lighting;
  beat(1, 5, 2500);
  const changed = session.snapshot().lighting;
  assert.deepEqual(changed.profile, lightingProfile('mid', 'chorus', 'subtle'));
  assert.notDeepEqual(changed.spots[0]!.color, before.spots[0]!.color);
  assert.deepEqual(lightingFrame(changed, 2500).spots[0]!.color, lightingFrame(outgoing, 2500).spots[0]!.color);
  emit('structure', 2501, structure('hot', { ...source, id: 99 }));
  beat(1, 9, 4500);
  assert.deepEqual(session.snapshot().lighting.profile, changed.profile);
  emit('track', 4501, { player: 1, source: { ...source, id: 2 } });
  beat(1, 1, 5000);
  assert.deepEqual(session.snapshot().lighting.profile, lightingProfile(null, null));
});

const hue = (color: readonly number[]) => {
  const [r, g, b] = color as [number, number, number];
  const max = Math.max(r, g, b), delta = max - Math.min(r, g, b);
  return (((max === r ? (g - b) / delta : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4) * 60) + 360) % 360;
};

test('phrase colors remain bounded and energy only shifts hue by up to eight degrees', () => {
  for (const phrase of [null, 'verse-1', 'bridge', 'intro', 'outro', 'chorus', 'break', 'unknown']) {
    const neutral = phrasePalette(phrase);
    assert.notDeepEqual(neutral[0], neutral[1]);
    for (const energy of [0, 0.25, 0.5, 0.75, 1]) {
      phrasePalette(phrase, energy).forEach((color, i) => {
        assert.ok(color.every(channel => channel >= 0 && channel <= 1));
        assert.equal(color[3], 0);
        const difference = Math.abs(hue(color) - hue(neutral[i]!));
        assert.ok(Math.min(difference, 360 - difference) <= 8 + 1e-10);
        assert.ok(Math.abs(Math.max(...color) - Math.max(...neutral[i]!)) < 1e-10);
      });
    }
    assert.deepEqual(phrasePalette(phrase, NaN), neutral);
    assert.deepEqual(phrasePalette(phrase, -1), phrasePalette(phrase, 0));
    const saturation = (c: readonly number[]) => (Math.max(...c.slice(0, 3)) - Math.min(...c.slice(0, 3))) / Math.max(...c);
    assert.ok(saturation(phrasePalette(phrase, 0)[0]) < saturation(phrasePalette(phrase, 1)[0]));
  }
});

test('cached slow energy rejects isolated peaks and has neutral fallback outside known positions', () => {
  const quiet = prepareWaveform(Array(400).fill(0), 50);
  const loud = prepareWaveform(Array(400).fill(31), 50);
  const spike = prepareWaveform([...Array(100).fill(0), 31, ...Array(100).fill(0)], 50);
  assert.equal(waveformEnergy(quiet, 15000), 0);
  assert.ok(waveformEnergy(loud, 15000) > 0.99);
  assert.ok(waveformEnergy(spike, 5000) < 0.025);
  assert.ok(waveformEnergy(spike, 5050) > 0);
  for (const position of [null, -1, 999999]) assert.equal(waveformEnergy(loud, position), 0.5);
  assert.equal(waveformEnergy(null, 0), 0.5);
});

test('palette and energy latch only on beat one, fade continuously and reset track identity', () => {
  const session = new ProDjLinkSession();
  const source = { id: 1, player: 1, slot: 'USB_SLOT' };
  const emit = (type: string, ms: number, payload: unknown) => session.applyRaw({ type, version: 2, ms, payload });
  const beat = (bar: number, track: number, ms: number) => emit('beat', ms, { player: 1, tempo: 120, beatWithinBar: bar, trackBeat: track });
  emit('track', 0, { player: 1, source });
  emit('master', 1, { player: 1, tempo: 120, bpm: 120, pitchPercent: 0, synced: false, bpmOnlySynced: false, beatWithinBar: 1, handoff: null });
  emit('structure', 2, { player: 1, source, bank: 'default', mood: 'mid', phrases: [{ startBeat: 1, beats: 100, kind: 'chorus' }] });
  emit('position', 3, { player: 1, source, positionMs: 15000, playbackStatus: 'playing' });
  emit('waveformData', 4, { player: 1, source, data: { sampleMs: 50, heights: Array(1000).fill(0) } });
  beat(1, 1, 500);
  const before = session.snapshot().lighting;
  assert.deepEqual(before.spots[0]!.color, phrasePalette('chorus', 0)[0]);
  assert.deepEqual(before.spots[4]!.color, phrasePalette('chorus', 0)[1]);
  emit('waveformData', 501, { player: 1, source, data: { sampleMs: 50, heights: Array(1000).fill(31) } });
  beat(2, 2, 1000);
  const mid = session.snapshot().lighting;
  assert.deepEqual(mid.spots[4]!.color, before.spots[4]!.color); // Beat 2 activates the right group.
  assert.deepEqual(lightingFrame(mid, 1000).spots[0]!.color, lightingFrame(before, 1000).spots[0]!.color);
  beat(3, 3, 1500); beat(4, 4, 2000);
  const outgoing = session.snapshot().lighting;
  beat(1, 5, 2500);
  const changed = session.snapshot().lighting;
  assert.notDeepEqual(changed.spots[0]!.color, before.spots[0]!.color);
  assert.deepEqual(lightingFrame(changed, 2500).spots[0]!.color, lightingFrame(outgoing, 2500).spots[0]!.color);
  emit('track', 2501, { player: 1, source: { ...source, id: 2 } });
  assert.equal(session.snapshot().lighting.dynamics, null);
  assert.ok(session.snapshot().lighting.spots.every(spot => spot.intensity === 0));
});

test('cool and warm retain their bank color family across every phrase and waveform energy', () => {
  for (const phrase of [null, 'intro', 'verse-1', 'bridge', 'chorus', 'break', 'outro']) {
    for (const energy of [0, 0.25, 0.5, 0.75, 1]) {
      for (const color of phrasePalette(phrase, energy, 'cool')) {
        assert.ok(hue(color) >= 175 && hue(color) <= 275, `cool ${phrase}: ${hue(color)}`);
      }
      for (const color of phrasePalette(phrase, energy, 'warm')) {
        assert.ok(hue(color) >= 10 && hue(color) <= 55, `warm ${phrase}: ${hue(color)}`);
      }
      for (const bank of ['cool', 'natural', 'hot', 'subtle', 'warm', 'vivid', 'club-1', 'club-2']) {
        const neutral = phrasePalette(phrase, 0.5, bank);
        phrasePalette(phrase, energy, bank).forEach((color, index) => {
          const difference = Math.abs(hue(color) - hue(neutral[index]!));
          assert.ok(Math.min(difference, 360 - difference) <= 8 + 1e-10);
        });
      }
    }
  }
});

test('chorus accent is stronger than the verse inside the bank; mood controls speed and calm breaks stay soft', () => {
  const saturation = (c: readonly number[]) => (Math.max(...c.slice(0, 3)) - Math.min(...c.slice(0, 3))) / Math.max(...c);
  const chorus = phrasePalette('chorus', 0.5, 'cool');
  const verse = phrasePalette('verse-1', 0.5, 'cool');
  assert.ok(saturation(chorus[0]) > saturation(verse[0]));
  assert.notDeepEqual(chorus[1], verse[1]); // Violet accent instead of cyan, same family.
  assert.ok(saturation(phrasePalette('break', 0.5, 'cool')[0]) < saturation(verse[0]));
  const mid = lightingProfile('mid', 'chorus', 'cool');
  assert.ok(lightingProfile('low', 'chorus', 'cool').stepBeats > mid.stepBeats);
  assert.ok(lightingProfile('mid', 'verse-1', 'cool').stepBeats > mid.stepBeats);
  assert.ok(mid.fadeFraction >= 0.75);
});


test('default phrases provide distinct base and accent colors', () => {
  const dominant = (color: readonly number[], channel: number) => color[channel]! > 0.85 && color.filter((_, index) => index < 3 && index !== channel).every(value => value < 0.15);
  for (const [phrase, first, second] of [['intro', 2, 1], ['verse-1', 1, 2], ['break', 0, 2], ['chorus', -1, 0]] as const) {
    const colors = phrasePalette(phrase);
    if (first >= 0) assert.ok(dominant(colors[0], first), phrase);
    assert.ok(dominant(colors[1], second), phrase);
  }
});

test('phrase geometry follows physical order from L1 through R4 within each bank', () => {
  const palette = phrasePalette('verse-1', 0.5, 'cool');
  const [base, accent] = palette;
  const soft = [0, 0, 0, 0.35];
  for (const kind of ['intro', 'outro']) {
    assert.deepEqual(phraseColors(kind, palette), [base, soft, base, base, base, base, soft, base]);
  }
  const verse = phraseColors('verse-1', palette);
  assert.deepEqual(verse, [...verse].reverse());
  assert.deepEqual(verse[0], base);
  assert.deepEqual(verse[3], accent);
  assert.equal(new Set(verse.map(c => c.join())).size, 4);
  const bridge = phraseColors('bridge', palette);
  assert.deepEqual(bridge[0], base);
  assert.deepEqual(bridge[7], accent);
  for (const kind of ['verse', 'bridge']) {
    assert.deepEqual(phraseColors(kind, palette, 0)[2], [0, 0, 0, 0.2]);
    assert.deepEqual(phraseColors(kind, palette, 1)[5], [0, 0, 0, 0.5]);
  }
  assert.equal(new Set(bridge.map(c => c.join())).size, 7);
  assert.deepEqual(phraseColors('chorus', palette), [base, accent, base, accent, accent, base, accent, base]);
  const wash = phraseColors('break', palette);
  assert.deepEqual(wash, Array(8).fill([0, 0, 0, 1]));
});

test('mood softens or strengthens saturation within the same bank', () => {
  const spread = (mood: string) => {
    const rgb = phrasePalette('verse', 0.5, 'subtle', mood)[0].slice(0, 3);
    return Math.max(...rgb) - Math.min(...rgb);
  };
  assert.ok(spread('LOW') < spread('mid'));
  assert.ok(spread('high') > spread('mid'));
  assert.equal(spread('unknown'), spread('mid'));
});

test('Camelot wraps at twelve, shares hues across relative keys and respects explicit banks', () => {
  const palette = (key: string, energy = 0.5, bank = 'default') => phrasePalette('chorus', energy, bank, null, key);
  for (let n = 1; n <= 12; n++) {
    const minor = palette(n + 'A')[0], major = palette(n + 'B')[0];
    assert.equal(Math.round(hue(minor)), (n - 1) * 30);
    assert.equal(Math.round(hue(major)), Math.round(hue(minor)));
    assert.ok(Math.min(...minor.slice(0, 3)) < Math.min(...major.slice(0, 3)));
    for (const letter of ['A', 'B']) {
      const key = n + letter;
      for (const energy of [0, 1]) {
        palette(key, energy).forEach((color, i) => {
          assert.ok(color.every(value => value >= 0 && value <= 1));
          const delta = Math.abs(hue(color) - hue(palette(key)[i]!));
          assert.ok(Math.min(delta, 360 - delta) <= 8.00001);
        });
      }
    }
  }
  assert.deepEqual(palette('13A'), phrasePalette('chorus'));
  assert.deepEqual(palette('8A', 0.4, 'cool'), phrasePalette('chorus', 0.4, 'cool'));
  assert.deepEqual(palette('8A', 0.5, 'unknown'), palette('8A'));
  assert.deepEqual(palette('Am'), palette('8A'));
});

test('Pro DJ Link takes the library key on one and fades to a corrected player key over two beats', () => {
  const session = new ProDjLinkSession(), source = { id: 1, player: 1, slot: 'USB_SLOT' };
  const emit = (type: string, ms: number, payload: object) =>
    session.applyRaw({ type, version: 2, ms, payload: { player: 1, ...payload } }).lighting;
  const beat = (n: number) => emit('beat', 500 * n, { beatWithinBar: (n - 1) % 4 + 1, trackBeat: n, tempo: 120 });
  emit('track', 0, { source });
  emit('master', 1, { tempo: 120, bpm: 120, pitchPercent: 0, synced: false, bpmOnlySynced: false, beatWithinBar: 1, handoff: null });
  emit('structure', 2, { source, bank: 'default', mood: 'mid', library: { keyName: 'Am' },
    phrases: [{ startBeat: 1, beats: 12, kind: 'chorus' }] });
  const first = beat(1).spots[0].color;
  assert.deepEqual(first, phrasePalette('chorus', 0.5, null, null, '8A')[0]);
  emit('track', 600, { source, keyName: 'D' });
  assert.deepEqual(beat(2).spots[0].color, first);
  const scene = beat(5);
  const next = phrasePalette('chorus', 0.5, null, null, '10B')[0];
  assert.deepEqual(lightingFrame(scene, 2500).spots[0].color, first);
  assert.notDeepEqual(lightingFrame(scene, 3000).spots[0].color, first);
  assert.deepEqual(lightingFrame(scene, 3500).spots[0].color, next);
  emit('track', 3600, { source: { ...source, id: 2 } });
  assert.deepEqual(beat(9).spots[0].color, phrasePalette(null)[0]);
});

test('explicit colour banks and breaks retain their palettes across accent blocks', () => {
  for (const step of [16, 48]) {
    assert.deepEqual(phrasePalette('verse', 0.4, 'cool', null, '9A', step), phrasePalette('verse', 0.4, 'cool'));
    assert.deepEqual(phrasePalette('break', 0.4, null, null, '9A', step), phrasePalette('break', 0.4, null, null, '9A'));
  }
});
