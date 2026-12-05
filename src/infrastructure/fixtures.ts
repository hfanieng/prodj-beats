import type { ProDjLinkEvent } from '../domain/events';

const beatStart = 1725728558100;
const beatDuration = 60000 / 129.92;

export const fixtureEvents: ProDjLinkEvent[] = [
  // Synthetic configuration for the demo; documentation addresses, no local network data.
  { type: 'diagnostics', version: 2, ms: 1725728557000, payload: {
    running: true, address: '203.0.113.20', interfaceName: 'demo0', interfaceLabel: 'Example adapter',
    player: 3, sendingStatus: false,
    interfaces: [{ name: 'demo0', label: 'Example adapter', addresses: ['203.0.113.20'] }],
    statuses: [{ player: 1, receivedAt: 1725728557000 }, { player: 2, receivedAt: 1725728557000 }]
  } },
  { type: 'master', version: 2, ms: 1725728557000, payload: {
    player: 1, tempo: 129.92, bpm: 128, pitchPercent: 1.5, beatWithinBar: 1,
    synced: true, bpmOnlySynced: false, handoff: null
  } },
  { type: 'onAir', version: 2, ms: 1725728557000, payload: { channels: [1, 2] } },
  { type: 'device', version: 2, ms: 1725728557000,
    payload: { active: true, name: 'XDJ-XZ', player: 33, address: '192.168.178.47' } },
  { type: 'mixer', version: 2, ms: 1725728557000,
    payload: { player: 33, bpm: 139.9, tempo: 139.9, pitchPercent: 0, master: false,
      synced: true, beatWithinBar: 1, beatMeaningful: false, masterHandoff: null } },
  {
    type: 'sys',
    version: 2,
    ms: 1725728557000,
    payload: {
      code: 200,
      msg: 'Fixture session started'
    }
  },
  {
    type: 'device',
    version: 2,
    ms: 1725728557100,
    payload: {
      active: true,
      name: 'XDJ-XZ',
      player: 1
    }
  },
  {
    type: 'track',
    version: 2,
    ms: 1725728557979,
    payload: {
      album: 'Herzeleid',
      artist: 'Rammstein',
      cues: [{ comment: '', ms: 793 }],
      duration: 315000,
      player: 1,
      source: {
        id: 7216,
        player: 1,
        slot: 'SD_SLOT'
      },
      tempo: 129.92,
      title: 'Wollt ihr das Bett in Flammen sehen',
      year: 1995
    }
  },
  {
    type: 'structure',
    version: 2,
    ms: 1725728557981,
    payload: {
      source: { id: 7216, player: 1, slot: 'SD_SLOT' },
      bank: 'default',
      mood: 'mid',
      player: 1,
      phrases: [
        { startBeat: 1, beats: 8, kind: 'intro' },
        { startBeat: 9, beats: 8, kind: 'verse_1' },
        { startBeat: 17, beats: 8, kind: 'break' },
        { startBeat: 25, beats: 8, kind: 'chorus' }
      ]
    }
  },
  {
    type: 'position', version: 2, ms: beatStart - 1,
    payload: { player: 1, source: { id: 7216, player: 1, slot: 'SD_SLOT' }, positionMs: 0, playbackStatus: 'playing' }
  },
  // Consecutive, synthetic beats make three phrase transitions observable in real time.
  ...Array.from({ length: 32 }, (_, index): ProDjLinkEvent => ({
    type: 'beat', version: 2, ms: beatStart + Math.round(index * beatDuration),
    payload: { beatWithinBar: index % 4 + 1, trackBeat: index + 1,
      master: true, onAir: true, player: 1, tempo: 129.92 }
  }))
];
