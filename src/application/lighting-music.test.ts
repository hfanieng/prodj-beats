import test from 'node:test';
import assert from 'node:assert/strict';
import { ProDjLinkSession } from './session';
import { musicalEnergy } from '../domain/lighting-music';

const source = { id: 1, player: 2, slot: 'USB_SLOT' };
const master = (player: number) => ({ player, tempo: 126, bpm: 120, pitchPercent: 5,
  beatWithinBar: 1, synced: true, bpmOnlySynced: false, handoff: null });

function setup() {
  const session = new ProDjLinkSession();
  let time = 0;
  const emit = (type: string, payload: unknown) => session.applyRaw({ type, payload, version: 2, ms: ++time });
  emit('track', { player: 1, source, tempo: 120, keyName: 'C' });
  emit('master', master(1));
  emit('position', { player: 1, source, positionMs: 0, playbackStatus: 'playing', liveBpm: 126 });
  return { session, emit };
}

test('music keeps track identity, contiguous phrases, clock and asset provenance separate', () => {
  const { emit, session } = setup();
  const waveform = { heights: [0, 31, 31], sampleMs: 50 };
  emit('structure', { source, player: 1, mood: 'mid', bank: 'hot', library: { waveform }, phrases: [
    { startBeat: 1, beats: 8, kind: 'verse-1b' }, { startBeat: 9, beats: 8, kind: 'chorus' },
    { startBeat: 19, beats: 4, kind: 'outro' }
  ] });
  const beat = (trackBeat: number) => emit('beat', { player: 1, beatWithinBar: 1, trackBeat, tempo: 126 });
  const snapshot = beat(5);
  const d = snapshot.music.leader!;
  assert.deepEqual(d.source, source);
  assert.equal(d.input, 'prodj-link');
  assert.equal(d.player, 1);
  assert.equal(d.originalCamelot, '8B');
  assert.equal(d.originalBpm, 120);
  assert.equal(d.liveBpm, 126);
  assert.equal(d.current?.role, 'body');
  assert.equal(d.upcoming?.role, 'peak');
  assert.equal(d.remainingBeats, 4);
  assert.equal(snapshot.lighting.phrase, 'verse-1b');
  assert.equal(d.waveformOrigin, 'sqlite');
  assert.equal(d.dynamics?.waveform, snapshot.lighting.dynamics?.waveform);
  assert.equal(d.dynamics?.rate, 1.05);
  assert.ok(musicalEnergy(d, 60).energy! > 0);
  assert.equal(musicalEnergy(d, 500).energy, null);
  assert.equal(beat(9).music.leader?.upcoming, null);
  const live = emit('waveformData', { player: 1, source, data: waveform });
  assert.equal(live.music.leader?.waveformOrigin, 'player');
  const changed = emit('track', { player: 1, source: { ...source, player: 1 } }).music.leader!;
  assert.equal(changed.waveformOrigin, null);
  assert.equal(changed.dynamics, null);
  assert.equal(changed.current, null);
  assert.equal(changed.liveBpm, null);
  assert.equal(changed.originalBpm, null);
  assert.equal(emit('waveformData', { player: 1, source, data: waveform }).music.leader?.waveformOrigin, null);
  assert.equal(session.disconnect().music.leader, null);
  assert.ok(session.reset().music.decks.every(deck => deck.source == null));
});

test('OSC beat evidence stays with its own deck and an announcement cannot select a scene', () => {
  const { emit } = setup();
  const osc = { id: 2, player: 2, slot: 'djay-osc' };
  emit('track', { player: 2, source: osc });
  emit('position', { player: 2, source: osc, playbackKey: 0, positionMs: 2000, playbackStatus: 'playing' });
  emit('onAir', { channels: [2] });
  const pulse = { player: 2, trackBeat: null, beatWithinBar: 1, tempo: 120, section: 'Pre-Chorus',
    upcomingSection: 'Drop', previousBeatPeakDb: -12, sectionChangeOffsetMs: 0 };
  const idle = emit('beat', pulse);
  assert.equal(idle.music.leader?.player, 1);
  assert.equal(idle.lighting.status, 'waiting');
  assert.deepEqual(idle.music.onAirChannels, [2]);
  assert.equal(idle.music.decks[1].onAir, null);
  assert.equal(emit('master', master(2)).lighting.status, 'waiting');
  const active = emit('beat', pulse);
  assert.equal(active.music.leader?.playbackCamelot, '8B');
  assert.equal(active.music.leader?.current?.role, 'build');
  assert.equal(active.music.leader?.upcoming?.role, 'peak');
  assert.equal(active.lighting.pattern, 'buildup');
  assert.equal(active.lighting.sectionCue, true);
  assert.ok(active.lighting.beatBrightness! > 0);
  const seek = emit('beat', { player: 2, beatWithinBar: null, trackBeat: null });
  assert.equal(seek.music.leader?.previousBeatPeakDb, null);
  assert.equal(seek.music.leader?.current, null);
  assert.equal(seek.music.leader?.upcoming, null);
  assert.equal(seek.lighting.status, 'waiting');
  assert.equal(emit('device', { player: 2, name: 'Deck', active: false }).music.leader, null);
});
