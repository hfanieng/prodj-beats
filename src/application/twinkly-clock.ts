import type { Phrase } from '../domain/deck';
import type { SessionSnapshot } from './session';

const variants = ['classic', 'smooth', 'cascade'] as const;
type Variant = typeof variants[number];
export type FanCue = {
  variant: Variant; beat: number; gain: number;
  blend?: { to: Variant; amount: number };
};
const block = 32;

function phraseVariant(kind: string): Variant | undefined {
  const name = kind.toLowerCase().replace(/[-_ ]/g, '');
  if (/^(intro|outro|break|down|bridge)/.test(name)) return 'smooth';
  if (/^(verse|groove|instrumental|up|buildup|prechorus)/.test(name)) return 'classic';
  if (/^(chorus|drop)/.test(name)) return 'cascade';
}

// Resolve the current and upcoming looks on the same timeline, including gaps
// in the analysis. Only the animation advances during a missed pulse.
function look(beat: number, phrases: readonly Phrase[]): Pick<FanCue, 'variant' | 'blend'> {
  function at(step: number) {
    const position = step + 1;
    const phrase = phrases.find(p => position >= p.startBeat && position < p.startBeat + p.beats);
    return (phrase && phraseVariant(phrase.kind)) ?? variants[Math.floor(step / block) % variants.length]!;
  }
  const step = Math.floor(beat);
  const variant = at(step);
  const distance = at(step + 1) === variant ? 2 : 1;
  const to = at(step + distance);
  if (to === variant) return { variant };
  // A single-beat section must enter at full strength before fading out.
  const length = distance === 1 && (step === 0 || at(step - 1) !== variant) ? 1 : 2;
  const t = 1 - (step + distance - beat) / length;
  if (t <= 0) return { variant };
  return { variant, blend: { to, amount: t * t * (3 - 2 * t) } };
}

// Follow LightingPreview, or the sole live deck when master data is absent. Prediction affects only the rendered frame.
export class TwinklyClock {
  private at = -1;
  private step = -1;
  private key = '';
  private duration = 0;
  private phrases: readonly Phrase[] = [];

  private bar: number | null = null;

  private pulse(at: number, duration: number, trackBeat: number | null) {
    const elapsed = this.at < 0 ? 0 : (at - this.at) / this.duration;
    const skipped = elapsed >= 1.5 && elapsed < 2.5;
    // Real positions always win, including seeks and loops.
    this.step = trackBeat == null ? this.step + (skipped ? 2 : 1) : trackBeat - 1;
    this.at = at;
    this.duration = duration;
  }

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
      this.phrases = beat?.trackBeat != null ? deck?.structure?.phrases ?? [] : [];
      if (!beat?.tempo || lastEvent?.type !== 'beat' || lastEvent.ms !== beat.updatedAt ||
          lastEvent.payload.player !== deck?.player || beat.updatedAt <= this.at ||
          (beat.beatWithinBar === this.bar && beat.updatedAt - this.at < this.duration / 2)) return;
      this.bar = beat.beatWithinBar;
      this.pulse(beat.updatedAt, 60000 / beat.tempo, beat.trackBeat);
      return;
    }
    const deck = decks.find(d => d.player === lighting.player);
    const beat = deck?.beat;
    this.phrases = beat?.trackBeat != null ? deck?.structure?.phrases ?? [] : [];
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
    // The first live pulse already carries tempo. Bridge one missing pulse from startup.
    const limit = 2;
    if (phase >= limit + 0.5) return null;
    const beat = this.step + Math.min(phase, limit - 0.00001);
    return {
      ...look(beat, this.phrases),
      beat,
      gain: gain * (1 - 2 * Math.max(0, phase - limit))
    };
  }
}
