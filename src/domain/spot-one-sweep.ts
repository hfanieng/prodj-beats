import { darkSpotOneLook, tiltFilters, type SpotOneAim, type SpotOneLook, type SpotOneScene } from './purelight-muvy-spotone';

export const spotOneSweepDurationMs = 16_000;
const fadeMs = 1000;
export const trussSweepGain = 0.15;
const gobos = [12, 20, 28, 12] as const;
type Filters = ReturnType<typeof tiltFilters>;
const panSetupMs = 4_000;
const panSweepDurationMs = spotOneSweepDurationMs + 2 * panSetupMs;

export type SweepAxes = { pan: boolean; tilt: boolean };
export type Sweep = { axis: keyof SweepAxes; progress: number; filters?: Filters };

export type LightingCue = { gain: number; sweep?: Sweep };

function ease(progress: number) {
  return (1 - Math.cos(Math.PI * progress)) / 2;
}

function beamDimmer(progress: number, master: number) {
  const edge = Math.min(progress, 1 - progress) * spotOneSweepDurationMs;
  return Math.round(89 * master * ease(Math.min(1, edge / fadeMs)));
}

export function sweepAxes(aims: Iterable<SpotOneAim | undefined>): SweepAxes {
  // Fixed heads do not join the choreography. All participating heads must support the same axis.
  const moving = [...aims].filter((aim): aim is SpotOneAim =>
    aim?.panTarget !== undefined || aim?.lowerTilt !== undefined);
  return {
    pan: moving.length > 0 && moving.every(aim => aim.panTarget !== undefined),
    tilt: moving.length > 0 && moving.every(aim => aim.lowerTilt !== undefined)
  };
}

function easedPosition(start: number, end: number, progress: number) {
  return Math.round(start + (end - start) * ease(progress));
}

function wheelLook(progress: number, filters: Filters, master: number) {
  const step = Math.min(gobos.length - 1, Math.floor(progress * gobos.length));
  const ms = progress * spotOneSweepDurationMs;
  const interval = spotOneSweepDurationMs / gobos.length;
  const distance = Math.abs(ms - Math.round(ms / interval) * interval);
  const gain = ease(Math.min(1, Math.max(0, (distance - 100) / 300)));
  return { color: filters[step % 2]!, gobo: gobos[step]!, dimmer: beamDimmer(progress, master * gain) };
}

export function sweepLook(aim: SpotOneAim, sweep: Sweep, master: number, playing: boolean): SpotOneLook & { pan: number; tilt: number } {
  const { axis, progress, filters } = sweep;
  const home = { ...darkSpotOneLook, pan: aim.pan, tilt: aim.tilt };
  const at = progress * panSweepDurationMs;
  const travel = axis === 'tilt' ? progress : (at - panSetupMs) / spotOneSweepDurationMs;
  const lateral = axis === 'pan';
  if (lateral && aim.panTarget === undefined) return home;
  const panTilt = aim.panTilt ?? aim.tilt;
  if (travel < 0 || travel >= 1) {
    if (!lateral) return home;
    const tiltProgress = travel < 0 ? at / panSetupMs : (panSweepDurationMs - at) / panSetupMs;
    return { ...home, tilt: easedPosition(aim.tilt, panTilt, tiltProgress) };
  }

  const pan = lateral ? easedPosition(aim.pan, aim.panTarget!, travel * 2) : aim.pan;
  const tilt = lateral ? panTilt : easedPosition(aim.tilt, aim.lowerTilt ?? aim.tilt, travel * 2);
  if (!playing || !filters || (pan === aim.pan && tilt === aim.tilt)) return { ...home, pan, tilt };
  return { ...wheelLook(travel, filters, master), pan, tilt };
}

/** Shared cues for both universes. Only real downbeats advance the rest between sweeps. */
export class SpotOneSweep {
  private active?: { at: number; axis: Sweep['axis']; filters?: Filters };
  private panNext = false;
  private onDownbeat = false;
  private idleDownbeats = 0;
  private played = false;
  private phrase: string | null | undefined;

  reset() {
    this.active = undefined;
    this.phrase = undefined;
    this.panNext = false;
    this.onDownbeat = false;
    this.idleDownbeats = 0;
    this.played = false;
  }

  sample(scene: SpotOneScene, at: number, axes: SweepAxes): LightingCue {
    if (this.active && (at < this.active.at || !axes[this.active.axis])) this.reset();
    if (scene.status === 'waiting' && !this.active) this.reset();
    // Finish the handoff for both universe renders before accepting another section.
    if (this.active && at - this.active.at >= 2 * fadeMs +
        (this.active.axis === 'pan' ? panSweepDurationMs : spotOneSweepDurationMs)) this.active = undefined;
    const downbeat = scene.status === 'synced' && scene.beatWithinBar === 1;
    const fresh = downbeat && !this.onDownbeat;
    this.onDownbeat = downbeat;
    if (scene.phrase !== this.phrase) {
      this.phrase = scene.phrase;
      this.idleDownbeats = 0;
      this.played = false;
    }
    if (!this.active && downbeat && (axes.pan || axes.tilt)) {
      if (fresh || !this.idleDownbeats) this.idleDownbeats++;
      const phrase = scene.phrase;
      const sideCue = phrase?.startsWith('bridge') || phrase === 'instrumental';
      const body = phrase?.startsWith('verse') || phrase === 'groove';
      const alternating = body || phrase?.startsWith('chorus') || phrase === 'buildup' || phrase === 'prechorus';
      const ready = this.played ? this.idleDownbeats >= 5 : !body || this.idleDownbeats >= 2;
      if (ready && (sideCue || alternating || phrase === 'drop')) {
        const pan = axes.pan && (!axes.tilt || sideCue || (alternating && this.panNext));
        this.active = { at, axis: pan ? 'pan' : 'tilt' };
        this.panNext = !pan;
        this.played = true;
        this.idleDownbeats = 0;
      }
    }
    if (!this.active) return { gain: 1 };
    const duration = this.active.axis === 'pan' ? panSweepDurationMs : spotOneSweepDurationMs;
    // Keep the live RGBW pattern underneath both axes, including dark positioning.
    const elapsed = at - this.active.at - fadeMs;
    if (elapsed < 0) return { gain: trussSweepGain + (1 - trussSweepGain) * ease(-elapsed / fadeMs) };
    if (elapsed < duration) {
      // Latch once after the outgoing scene has faded. Both universes share the same cue.
      this.active.filters ??= tiltFilters(scene);
      return { gain: trussSweepGain, sweep: { axis: this.active.axis, progress: elapsed / duration, filters: this.active.filters } };
    }
    return { gain: trussSweepGain + (1 - trussSweepGain) * ease((elapsed - duration) / fadeMs) };
  }
}
