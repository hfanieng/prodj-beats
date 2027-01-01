import { dmxTargetIndices, type DmxCommand, type DmxControlState } from '../domain/dmx-control';
import type { LightOutput } from '../domain/light-output';
import { darkUniverse, encodeMonitorUniverse, MONITOR_PATCH, type LightingPatch } from '../domain/lighting-patch';

/** Manual levels belong to the sender so every browser controls the same output. */
export class DmxControl {
  private readonly state: DmxControlState = {
    mode: 'automatic', blackout: false, master: 100,
    spots: MONITOR_PATCH.map(() => ({ red: 0, green: 0, blue: 0, white: 0, intensity: 100 }))
  };
  private manualFrame: Uint8Array | undefined;

  constructor(private currentPatch: LightingPatch = MONITOR_PATCH) {}

  get patch(): LightingPatch { return this.currentPatch; }

  setPatch(patch: LightingPatch) {
    this.currentPatch = patch;
    this.manualFrame = undefined;
  }

  snapshot(): DmxControlState {
    return structuredClone(this.state);
  }

  apply(command: DmxCommand): boolean {
    switch (command.type) {
      case 'mode': this.state.mode = command.value; break;
      case 'blackout': this.state.blackout = command.value; break;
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

  frame(automatic: () => { spots: readonly (LightOutput & { id: string })[] }, patch = this.patch): Uint8Array {
    if (this.state.blackout) return darkUniverse(patch);
    const master = this.state.master / 100;
    if (this.state.mode === 'automatic') return encodeMonitorUniverse(automatic(), master, patch);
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
