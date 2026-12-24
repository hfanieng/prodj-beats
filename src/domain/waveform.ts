/** Immutable, position-indexed brightness envelope. No clock or audio input. */
export interface WaveformEnvelope {
  readonly levels: readonly number[];
  readonly meanEnergy?: number;
  readonly energyLevels?: readonly number[];
  readonly heights?: readonly number[];
  readonly sampleMs: number;
}

const energyTimeMs = 2000;

export function prepareWaveform(heights: readonly number[], sampleMs: number): WaveformEnvelope {
  let envelope = 0, energy = 0, total = 0;
  const energyLevels: number[] = [];
  const levels = heights.map(height => {
    const raw = height / 31; // Fixed waveform scale; no automatic gain in quiet passages.
    // A separate, slow envelope keeps peaks out of color selection.
    energy += (raw - energy) * (1 - Math.exp(-sampleMs / energyTimeMs));
    energyLevels.push(energy);
    total += raw;
    const alpha = 1 - Math.exp(-sampleMs / (raw > envelope ? 80 : 350));
    envelope += (raw - envelope) * alpha;
    const peak = Math.min(0.15, Math.max(0, raw - envelope) * 0.3);
    return Math.min(1, 0.2 + envelope * 0.65 + peak);
  });
  // Session snapshots share these immutable arrays across beats and position updates.
  return Object.freeze({
    meanEnergy: heights.length ? total / heights.length : undefined,
    levels: Object.freeze(levels), energyLevels: Object.freeze(energyLevels),
    heights: Object.freeze([...heights]), sampleMs
  });
}

function sampleIndex(waveform: WaveformEnvelope, positionMs: number | null): number {
  return positionMs === null ? -1 : Math.floor(positionMs / waveform.sampleMs);
}

export function waveformEnergy(waveform: WaveformEnvelope | null | undefined, positionMs: number | null): number {
  return waveform?.energyLevels?.[sampleIndex(waveform, positionMs)] ?? 0.5;
}

export function relativeSongEnergy(waveform: WaveformEnvelope | null | undefined, positionMs: number | null) {
  if (waveform?.meanEnergy == null) return null;
  const index = sampleIndex(waveform, positionMs);
  const energy = waveform.energyLevels?.[index];
  if (energy === undefined) return null;
  // Apply the same start-up ramp to the reference so a flat track never starts with a false dip.
  const ramp = 1 - Math.exp(-(index + 1) * waveform.sampleMs / energyTimeMs);
  return energy - waveform.meanEnergy * ramp;
}

export function waveformMeter(waveform: WaveformEnvelope | null | undefined, positionMs: number | null) {
  if (!waveform?.heights || positionMs === null) return null;
  const index = sampleIndex(waveform, positionMs);
  const energy = waveform.energyLevels?.[index];
  if (energy === undefined || index >= waveform.heights.length) return null;

  // A trailing window follows seeks and pauses without a second clock or a history buffer.
  const first = Math.max(0, Math.floor((positionMs - 300) / waveform.sampleMs) + 1);
  let peak = waveform.heights[index]!;
  for (let i = first; i < index; i++) peak = Math.max(peak, waveform.heights[i]!);
  return { energy, peak: peak / 31 };
}

export function waveformBrightness(waveform: WaveformEnvelope | null | undefined, positionMs: number | null): number {
  if (!waveform || positionMs === null || positionMs < 0) return 1;
  const index = positionMs / waveform.sampleMs;
  const low = Math.floor(index);
  if (low >= waveform.levels.length) return 1;
  const a = waveform.levels[low]!;
  const b = waveform.levels[Math.min(low + 1, waveform.levels.length - 1)]!;
  return a + (b - a) * (index - low);
}

export function samplePeaks(length: number, height: (frame: number) => number) {
  // Match the v2 envelope used by beat-link: peak per 50 ms from 150 frames/s.
  const count = Math.ceil(length * 20 / 150);
  if (!count || count > 144000) return undefined;
  const heights = Array.from({ length: count }, (_, bin) => {
    const start = Math.ceil(bin * 150 / 20);
    const end = Math.min(length, Math.ceil((bin + 1) * 150 / 20));
    let peak = 0;
    for (let frame = start; frame < end; frame++) peak = Math.max(peak, height(frame));
    return Math.max(0, Math.min(31, Math.round(peak)));
  });
  return { sampleMs: 50 as const, heights };
}
