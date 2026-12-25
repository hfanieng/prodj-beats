export type Bands = Readonly<{ bass: number; mid: number; high: number }>;
export type Spectrum = Readonly<{ sampleMs: 50; levels: readonly number[] }>;

// PWV7 contains mid, high, bass at 150 Hz. Store one packed RGB-sized
// integer per 50 ms, independent of the player's broadband waveform.
export function spectrumFromPwv7(data: Uint8Array): { sampleMs: 50; levels: number[] } | undefined {
  if (!data.length || data.length % 3 || data.length > 1080000 * 3) return;
  const levels: number[] = [];
  let bass = 0, mid = 0, high = 0;
  const follow = (previous: number, value: number) =>
    previous + (value - previous) * (value > previous ? 0.6 : 0.2);
  const pack = (value: number) => Math.min(255, Math.round(value * 255 / 127));
  for (let first = 0; first < data.length / 3;) {
    const end = Math.min(data.length / 3, Math.ceil((levels.length + 1) * 7.5));
    let b = 0, m = 0, h = 0;
    for (let i = first; i < end; i++) {
      m += data[i * 3] ** 2;
      h += data[i * 3 + 1] ** 2;
      b += data[i * 3 + 2] ** 2;
    }
    const count = end - first;
    bass = follow(bass, Math.sqrt(b / count));
    mid = follow(mid, Math.sqrt(m / count));
    high = follow(high, Math.sqrt(h / count));
    levels.push((pack(bass) << 16) | (pack(mid) << 8) | pack(high));
    first = end;
  }
  return { sampleMs: 50, levels };
}

export type SpectrumWindow = Readonly<{ startMs: number; levels: readonly number[] }>;
export type PlayingSpectrum = SpectrumWindow & { positionMs: number; at: number; rate: number; playing: boolean };

// Keep OSC events and per-deck snapshots small. A seek replaces the window.
export function spectrumWindow(spectrum: Spectrum | undefined, positionMs: number | null) {
  if (!spectrum || positionMs == null || positionMs < 0) return;
  const first = Math.floor(positionMs / spectrum.sampleMs);
  if (first >= spectrum.levels.length) return;
  return { startMs: first * spectrum.sampleMs, levels: spectrum.levels.slice(first, first + 30) };
}

export function playingBands(spectrum: PlayingSpectrum | undefined, now: number) {
  if (!spectrum) return null;
  const elapsed = spectrum.playing ? Math.max(0, now - spectrum.at) * spectrum.rate : 0;
  return bandsAt(spectrum, spectrum.positionMs + elapsed);
}

export function bandsAt(spectrum: SpectrumWindow | undefined, positionMs: number | null): Bands | null {
  if (!spectrum || positionMs == null || positionMs < 0) return null;
  const value = spectrum.levels[Math.floor((positionMs - spectrum.startMs) / 50)];
  if (value === undefined) return null;
  return { bass: (value >>> 16) / 255, mid: ((value >>> 8) & 255) / 255, high: (value & 255) / 255 };
}

// Relative analysis levels, never a measurement of output loudness.
export function bandEnergy(bands: Bands) {
  return Math.sqrt((bands.bass ** 2 + bands.mid ** 2 + bands.high ** 2) / 3);
}

export function frequencyGain(bands: Bands | null | undefined, back: boolean, pair: number, phase: number) {
  if (!bands) return 1;
  const pulse = Math.max(0, 1 - phase * 2);
  const emphasis = back ? bands.high : pair < 2 ? bands.mid : bands.bass * pulse + bands.mid * (1 - pulse);
  return 0.65 + 0.15 * bandEnergy(bands) + 0.2 * emphasis;
}
