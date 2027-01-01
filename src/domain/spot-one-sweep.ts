import { darkSpotOneLook, tiltFilters, type SpotOneAim, type SpotOneLook, type SpotOneScene } from './purelight-muvy-spotone';

export const spotOneSweepDurationMs = 16_000;
const fadeMs = 1000;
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
  const axes = { pan: false, tilt: false };
  for (const aim of aims) {
    axes.pan ||= aim?.panTarget !== undefined;
    axes.tilt ||= aim?.lowerTilt !== undefined;
  }
  return axes;
}

function easedPosition(start: number, end: number, progress: number) {
  return Math.round(start + (end - start) * ease(progress));
}

export function sweepLook(aim: SpotOneAim, sweep: Sweep, master: number, playing: boolean): SpotOneLook & { pan: number; tilt: number } {
  const { axis, progress } = sweep;
  if (axis === 'tilt') {
    const tilt = easedPosition(aim.tilt, aim.lowerTilt ?? aim.tilt, progress * 2);
    const home = { ...darkSpotOneLook, pan: aim.pan, tilt };
    if (!playing || tilt === aim.tilt || !sweep.filters) return home;
    const step = Math.min(gobos.length - 1, Math.floor(progress * gobos.length));
    // Dip around each wheel change without interrupting the eased Tilt trajectory.
    const ms = progress * spotOneSweepDurationMs;
    const interval = spotOneSweepDurationMs / gobos.length;
    const distance = Math.abs(ms - Math.round(ms / interval) * interval);
    const gain = ease(Math.min(1, Math.max(0, (distance - 100) / 300)));
    return { ...home, color: sweep.filters[step % 2]!, gobo: gobos[step]!,
      dimmer: beamDimmer(progress, master * gain) };
  }

  const at = progress * panSweepDurationMs;
  const panTilt = aim.panTilt ?? aim.tilt;
  const travel = (at - panSetupMs) / spotOneSweepDurationMs;
  // Bring Tilt into position and park again with the beam dark and Pan at home.
  if (travel < 0 || travel >= 1) {
    const tiltProgress = travel < 0 ? at / panSetupMs : (panSweepDurationMs - at) / panSetupMs;
    return { ...darkSpotOneLook, pan: aim.pan, tilt: easedPosition(aim.tilt, panTilt, tiltProgress) };
  }

  // Fixed positions only. Hold each gobo for four seconds during the Pan cue.
  const lit = playing && aim.panTarget !== undefined;
  return { ...darkSpotOneLook, pan: easedPosition(aim.pan, aim.panTarget ?? aim.pan, travel * 2), tilt: panTilt,
    gobo: lit ? gobos[Math.floor(travel * 4)]! : 0, dimmer: lit ? beamDimmer(travel, master) : 0 };
}

/** One eased out-and-back cue at the first downbeat of an eligible section. */
export class SpotOneSweep {
  private active?: { at: number; axis: Sweep['axis']; filters?: Filters };
  private phrase: string | null | undefined;

  reset() {
    this.active = undefined;
    this.phrase = undefined;
  }

  sample(scene: SpotOneScene, at: number, axes: SweepAxes): LightingCue {
    if (this.active && (at < this.active.at || !axes[this.active.axis])) this.reset();
    if (scene.status === 'waiting' && !this.active) this.reset();
    if (scene.status === 'synced' && scene.beatWithinBar === 1 && scene.phrase !== this.phrase) {
      this.phrase = scene.phrase;
      if (!this.active) {
        if (axes.pan && scene.phrase?.startsWith('bridge')) this.active = { at, axis: 'pan' };
        else if (axes.tilt && (scene.phrase?.startsWith('chorus') || scene.phrase === 'drop')) this.active = { at, axis: 'tilt' };
      }
    }
    if (!this.active) return { gain: 1 };
    const duration = this.active.axis === 'pan' ? panSweepDurationMs : spotOneSweepDurationMs;
    // Fade only at home. No RGBW contribution during travel or dark positioning.
    const elapsed = at - this.active.at - fadeMs;
    if (elapsed < 0) return { gain: ease(-elapsed / fadeMs) };
    if (elapsed < duration) {
      // Latch once after the outgoing scene has faded. Both universes share the same cue.
      if (this.active.axis === 'tilt') this.active.filters ??= tiltFilters(scene);
      return { gain: 0, sweep: { axis: this.active.axis, progress: elapsed / duration, filters: this.active.filters } };
    }
    if (elapsed < duration + fadeMs) return { gain: ease((elapsed - duration) / fadeMs) };
    this.active = undefined;
    return { gain: 1 };
  }
}
