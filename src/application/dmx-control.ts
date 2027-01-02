import { SpotOneSweep, sweepAxes } from '../domain/spot-one-sweep';
import { SpotOneDimming } from '../domain/purelight-muvy-spotone';
import { dmxTargetIndices, type DmxCommand, type DmxControlState } from '../domain/dmx-control';
import { darkUniverse, encodeMonitorUniverse, MONITOR_PATCH, type LightingPatch, type LightingScene } from '../domain/lighting-patch';

/** Manual levels belong to the sender so every browser controls the same output. */
export class DmxControl {
  private readonly state: DmxControlState = {
    mode: 'automatic', blackout: false, master: 100,
    spots: MONITOR_PATCH.map(() => ({ red: 0, green: 0, blue: 0, white: 0, intensity: 100 }))
  };
  private readonly spotOneSweep = new SpotOneSweep();
  private readonly spotOneDimming = new SpotOneDimming();
  private manualFrame: Uint8Array | undefined;

  constructor(private currentPatch: LightingPatch = MONITOR_PATCH) {}

  get patch(): LightingPatch { return this.currentPatch; }

  setPatch(patch: LightingPatch) {
    this.currentPatch = patch;
    this.spotOneSweep.reset();
    this.spotOneDimming.reset();
    this.manualFrame = undefined;
  }

  snapshot(): DmxControlState {
    return structuredClone(this.state);
  }

  apply(command: DmxCommand): boolean {
    switch (command.type) {
      case 'mode':
        if (this.state.mode !== command.value) {
          this.spotOneDimming.reset();
          this.spotOneSweep.reset();
        }
        this.state.mode = command.value;
        break;
      case 'blackout':
        if (command.value) {
          this.spotOneDimming.reset();
          this.spotOneSweep.reset();
        }
        this.state.blackout = command.value;
        break;
      case 'master': this.state.master = command.value; break;
      case 'level':
        if (this.state.mode !== 'manual') return false;
        for (const index of dmxTargetIndices(command.target)) {
          this.state.spots[index]![command.parameter] = command.value;
        }
        break;
    }
    this.manualFrame = undefined;
    return true;
  }

  frame(automatic: () => LightingScene, patch = this.patch, at = performance.now(),
    axes = sweepAxes(this.patch.map(fixture => fixture.spotOneAim))): Uint8Array {
    if (this.state.blackout) return darkUniverse(patch);
    const master = this.state.master / 100;
    if (this.state.mode === 'automatic') {
      const scene = automatic();
      const smoothed = patch.some(fixture => fixture.spotOneAim) ? this.spotOneDimming.sample(scene, at) : undefined;
      if (!axes.pan && !axes.tilt) this.spotOneSweep.reset();
      const { sweep, gain } = this.spotOneSweep.sample(scene, at, axes);
      return encodeMonitorUniverse(scene, sweep ? master : master * gain, patch, smoothed, sweep);
    }
    if (patch === this.patch && this.manualFrame) return this.manualFrame;
    const data = encodeMonitorUniverse({
      spots: MONITOR_PATCH.map(({ id }, index) => {
        const { red, green, blue, white, intensity } = this.state.spots[index]!;
        return { id, color: [red / 100, green / 100, blue / 100, white / 100], intensity: intensity / 100 };
      })
    }, master, patch);
    if (patch === this.patch) this.manualFrame = data;
    return data;
  }
}
