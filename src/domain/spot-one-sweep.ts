import { darkSpotOneLook, type SpotOneAim, type SpotOneLook, type SpotOneScene } from './purelight-muvy-spotone';

export const spotOneSweepDurationMs = 16_000;

export function sweepTilt(aim: SpotOneAim, progress: number): number {
  const lower = aim.lowerTilt ?? aim.tilt;
  const amount = (1 - Math.cos(2 * Math.PI * progress)) / 2;
  return Math.round(aim.tilt + (lower - aim.tilt) * amount);
}

export function sweepLook(aim: SpotOneAim, progress: number, master: number, playing: boolean): SpotOneLook & { tilt: number } {
  return {
    ...darkSpotOneLook,
    dimmer: playing && aim.lowerTilt !== undefined ? Math.round(89 * master) : 0,
    tilt: sweepTilt(aim, progress)
  };
}

/** One slow down-and-up run at the first downbeat of a chorus or drop. */
export class SpotOneSweep {
  private start: number | undefined;
  private phrase: string | null | undefined;

  reset() {
    this.start = undefined;
    this.phrase = undefined;
  }

  sample(scene: SpotOneScene, at: number): number | undefined {
    if (this.start !== undefined && at < this.start) this.reset();
    if (scene.status === 'waiting' && this.start === undefined) this.reset();
    if (scene.status === 'synced' && scene.beatWithinBar === 1 && scene.phrase !== this.phrase) {
      this.phrase = scene.phrase;
      if (this.start === undefined && (scene.phrase?.startsWith('chorus') || scene.phrase === 'drop')) this.start = at;
    }
    if (this.start === undefined) return;
    const progress = (at - this.start) / spotOneSweepDurationMs;
    if (progress < 1) return progress;
    this.start = undefined;
  }
}
