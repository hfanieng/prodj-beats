import type { SessionSnapshot } from './session';

export type FanCue = { variant: 'classic' | 'smooth' | 'cascade'; beat: number; gain: number };
const variants = ['classic', 'smooth', 'cascade'] as const;

// Follow LightingPreview, or the sole live deck when master data is absent. Prediction affects only the rendered frame.
export class TwinklyClock {
  private at = -1;
  private step = -1;
  private key = '';
  private duration = 0;

  private canBridge = false;

  private pulse(at: number, duration: number, trackBeat: number | null) {
    const elapsed = this.at < 0 ? 0 : (at - this.at) / this.duration;
    const skipped = this.canBridge && elapsed >= 1.5 && elapsed < 2.5;
    // Real positions always win, including seeks and loops.
    this.step = trackBeat == null ? this.step + (skipped ? 2 : 1) : trackBeat - 1;
    this.canBridge = (elapsed >= 0.5 && elapsed < 1.5) || skipped;
    this.at = at;
    this.duration = duration;
  }

  private bar: number | null = null;

  update({ lighting, decks, lastEvent }: SessionSnapshot) {
    if (lighting.player === null) {
      const now = lastEvent?.ms ?? 0;
      const candidates = decks.filter(({ beat, playbackStatus }) =>
        beat && !beat.restored && beat.beatWithinBar !== null && beat.tempo && beat.tempo > 0 &&
        now - beat.updatedAt < 2000 &&
        !['paused', 'cued', 'ended', 'stopped'].includes(playbackStatus ?? ''));
      const deck = candidates.length === 1 ? candidates[0] : undefined;
      const key = JSON.stringify(['solo', deck?.player, deck?.track?.source]);
      if (!deck || key !== this.key) {
        this.key = key;
        this.step = this.at = -1;
        this.bar = null;
      }
      const beat = deck?.beat;
      if (!beat?.tempo || lastEvent?.type !== 'beat' || lastEvent.ms !== beat.updatedAt ||
          lastEvent.payload.player !== deck?.player || beat.updatedAt <= this.at ||
          (beat.beatWithinBar === this.bar && beat.updatedAt - this.at < this.duration / 2)) return;
      this.bar = beat.beatWithinBar;
      this.pulse(beat.updatedAt, 60000 / beat.tempo, beat.trackBeat);
      return;
    }
    const deck = decks.find(d => d.player === lighting.player);
    const beat = deck?.beat;
    const key = JSON.stringify([lighting.player, deck?.track?.source]);
    if (key !== this.key || lighting.status !== 'synced') {
      this.key = key;
      this.step = this.at = -1;
    }
    const { at, duration } = lighting.animation;
    if (lighting.status !== 'synced' || !beat || beat.restored || beat.updatedAt !== at ||
        at <= this.at || !((beat.tempo ?? lighting.tempo ?? 0) > 0)) return;
    this.pulse(at, duration, beat.trackBeat);
  }

  sample(now: number, gain = 1): FanCue | null {
    if (this.step < 0 || now < this.at || !(this.duration > 0)) return null;
    const phase = (now - this.at) / this.duration;
    const limit = this.canBridge ? 2 : 1;
    if (phase >= limit + 0.5) return null;
    const beat = this.step + Math.min(phase, limit - 0.00001);
    return {
      variant: variants[Math.floor(beat / 36) % variants.length]!,
      beat,
      gain: gain * Math.min(1, 1 - 2 * Math.max(0, phase - limit))
    };
  }
}
