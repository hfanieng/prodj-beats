import { dmxTargetIndices, type DmxCommand, type DmxControlState } from '../domain/dmx-control';
import type { LightOutput } from '../domain/light-output';
import { encodeMonitorUniverse, MONITOR_PATCH, type LightingPatch } from '../domain/lighting-patch';
import { encodeApeLabsRgbw16 } from '../domain/fixture-profile';

export interface DmxTestTruss {
  name: string;
  addresses: readonly number[];
}

const trussHoldMs = 3000;

/** Manual levels belong to the sender so every browser controls the same output. */
export class DmxControl {
  private readonly state: DmxControlState = {
    mode: 'automatic', blackout: false, master: 100,
    spots: MONITOR_PATCH.map(() => ({ red: 0, green: 0, blue: 0, white: 0, intensity: 100 }))
  };
  private manualFrame: Uint8Array | undefined;
  private trussTest?: { started: number; trusses: readonly DmxTestTruss[] };

  constructor(private currentPatch: LightingPatch = MONITOR_PATCH,
    private readonly testTrusses: () => readonly DmxTestTruss[] = () => [],
    private readonly now = () => performance.now()) {}

  get patch(): LightingPatch { return this.currentPatch; }

  setPatch(patch: LightingPatch) {
    this.currentPatch = patch;
    this.manualFrame = undefined;
    this.trussTest = undefined;
  }

  snapshot(): DmxControlState {
    const active = this.activeTestTruss();
    return structuredClone(active ? { ...this.state, trussTest: active.name } : this.state);
  }

  private activeTestTruss(): DmxTestTruss | undefined {
    if (!this.trussTest) return;
    const index = Math.floor((this.now() - this.trussTest.started) / trussHoldMs);
    const active = this.trussTest.trusses[index];
    if (!active) this.trussTest = undefined;
    return active;
  }

  apply(command: DmxCommand): boolean {
    switch (command.type) {
      case 'mode':
        this.trussTest = undefined;
        this.state.mode = command.value;
        break;
      case 'blackout':
        if (command.value) this.trussTest = undefined;
        this.state.blackout = command.value;
        break;
      case 'master': this.state.master = command.value; break;
      case 'truss-test': {
        if (!command.value) {
          this.trussTest = undefined;
          break;
        }
        const trusses = this.testTrusses();
        if (this.state.blackout || !trusses.length) return false;
        this.trussTest = { started: this.now(), trusses };
        break;
      }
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

  frame(automatic: () => { spots: readonly (LightOutput & { id: string })[] }): Uint8Array {
    if (this.state.blackout) return new Uint8Array(512);
    const master = this.state.master / 100;
    const active = this.activeTestTruss();
    if (active) {
      const data = new Uint8Array(512);
      const levels = encodeApeLabsRgbw16({ color: [0, 0, 0, 1], intensity: 0.25 }, master);
      for (const address of active.addresses) data.set(levels, address - 1);
      return data;
    }
    if (this.state.mode === 'automatic') return encodeMonitorUniverse(automatic(), master, this.patch);
    return this.manualFrame ??= encodeMonitorUniverse({
      spots: MONITOR_PATCH.map(({ id }, index) => {
        const { red, green, blue, white, intensity } = this.state.spots[index]!;
        return { id, color: [red / 100, green / 100, blue / 100, white / 100], intensity: intensity / 100 };
      })
    }, master, this.patch);
  }
}
