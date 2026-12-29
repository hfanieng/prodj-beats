import { assessInput, type ObservedInput, type TwinklyStatus } from './input-status';
import { outputPreview } from './lighting-preview';
import { apeLabsSentPreviewRgb } from '../domain/fixture-profile';
import { MONITOR_PATCH } from '../domain/lighting-patch';
import { waveformMeter, type WaveformEnvelope } from '../domain/waveform';
import type { DeckState } from '../domain/deck';
import type { LiveSource } from '../domain/live-input';
import type { LightingOutputStatus } from '../domain/lighting-output-status';

// One 5-bit peak per two screen pixels. Envelopes are immutable across session snapshots.
const strips = new WeakMap<WaveformEnvelope, string>();
export function peakStrip(wave: WaveformEnvelope | null | undefined) {
  if (!wave?.heights?.length) return '';
  const cached = strips.get(wave);
  if (cached) return cached;
  const samples = wave.heights;
  const size = Math.min(480, samples.length);
  const peaks = new Uint8Array(size);
  samples.forEach((value, i) => {
    const bin = Math.floor(i * size / samples.length);
    peaks[bin] = Math.max(peaks[bin], value);
  });
  const result = Array.from(peaks, value => value.toString(32)).join('');
  strips.set(wave, result);
  return result;
}

export function songDisplay(deck: DeckState) {
  const { track, positionMs, waveform, structure, beat } = deck;
  if (!track) return null;
  const phrases = structure?.phrases.filter(p => p.beats > 0) ?? [];
  const number = beat?.trackBeat;
  const current = beat?.phrase;
  const next = number == null ? null : phrases.find(p => p.startBeat > number);
  const energy = waveformMeter(waveform, positionMs)?.energy;
  return {
    wave: peakStrip(waveform),
    progress: positionMs != null && track.duration ? Math.min(1, positionMs / track.duration) : null,
    energy: energy == null ? null : Math.round(100 * energy),
    key: track.keyName ?? null, mood: structure?.mood ?? null,
    sections: phrases.map(p => [p.startBeat - 1, p.beats, p.kind] as const),
    phraseBeat: current?.progressBeats == null ? null : current.progressBeats + 1,
    phraseLength: current?.beats ?? null,
    next: next?.kind ?? null,
    countdown: next && number != null ? next.startBeat - number : null
  };
}

// Compare analysed track keys, not live pitch. Unknown notation has no verdict.
function wheel(name?: string | null) {
  const key = name?.trim().replace('♯', '#').replace('♭', 'b');
  if (!key) return null;
  const code = /^(1[0-2]|[1-9])([AB])$/i.exec(key);
  if (code) return { index: Number(code[1]), minor: code[2].toUpperCase() === 'A' };
  const notes: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const note = /^([A-G])([b#]?)(m| min| maj)?$/.exec(key);
  if (!note) return null;
  const minor = note[3] === 'm' || note[3] === ' min';
  const semitone = notes[note[1]] + (note[2] === '#' ? 1 : note[2] === 'b' ? -1 : 0);
  // A minor key shares the wheel number of the major key three semitones up.
  return { index: (7 * (semitone + (minor ? 3 : 0)) + 7) % 12 + 1, minor };
}

export function keyMatch(first?: string | null, second?: string | null) {
  const a = wheel(first), b = wheel(second);
  if (!a || !b) return null;
  const distance = Math.abs(a.index - b.index);
  if (!distance) return a.minor === b.minor ? 'Gleich' : 'Paralleltonart';
  return a.minor === b.minor && (distance === 1 || distance === 11) ? 'Benachbart' : 'Entfernt';
}

// A single, bounded-rate stream for the iPad. No raw audio, artwork or full grids.
export function ipadOverview(input: Pick<ObservedInput, 'snapshot' | 'status'>, now: number,
  sender: LiveSource, twinkly: TwinklyStatus, output: LightingOutputStatus) {
  const link = assessInput(input, now);
  const { snapshot } = input;
  const decks = link.decks.filter(d => d.player <= 2).map(d => {
    const state = snapshot.decks.find(deck => deck.player === d.player);
    return { ...d, song: d.current && state ? songDisplay(state) : null };
  });
  const master = decks.some(d => d.current && d.player === link.leader) ? snapshot.master?.payload : null;
  const preview = outputPreview(output);
  const loop = output.dmx?.loopback;
  const lamps = MONITOR_PATCH.map(({ id }) => {
    const entry = (output.patch ?? MONITOR_PATCH).find(fixture => fixture.id === id);
    const item = entry && loop?.lastFrame?.find(fixture => fixture.id === id && fixture.startAddress === entry.startAddress);
    const values = preview.source === 'sent' ? preview.values.get(id)
      : preview.source === 'local' && !loop?.failed && item?.id === id ? item.values : null;
    return values ? 'rgb(' + apeLabsSentPreviewRgb(values).join(',') + ')' : null;
  });
  return {
    sender, twinkly, output: output.state,
    harmony: keyMatch(decks[0]?.song?.key, decks[1]?.song?.key),
    target: { transport: output.transport, address: output.address, device: output.device },
    inputs: { 'prodj-link': { ...link, decks } },
    sync: master?.synced ?? null, pitch: master?.pitchPercent ?? null,
    onAir: link.receiving ? snapshot.onAir?.payload.channels ?? null : null,
    lamps, preview: preview.label
  };
}
