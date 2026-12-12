import type { ApeAction } from '../domain/ape-lights';

type Light = Extract<ApeAction, { type: 'static' }>;

export function standlight(group: number, [red, green, blue, white, percent]: number[]): Light {
  const byte = (value: number) => Math.round(value * 255 / 100);
  return { type: 'static', group, values: [byte(red), byte(green), byte(blue), byte(white)], percent };
}

// One in-flight request. While it runs, retain just the latest complete fader state.
export class ApeFaders {
  private sent?: Light;
  private desired?: Light;
  private busy = false;
  private generation = 0;

  update(light: Light, send: (action: ApeAction) => Promise<void>) {
    this.desired = light;
    if (this.busy) return;
    return this.flush(send);
  }

  private async flush(send: (action: ApeAction) => Promise<void>) {
    this.busy = true;
    const generation = this.generation;
    try {
      while (this.desired) {
        const next: Light = this.desired;
        this.desired = undefined;
        const previous = this.sent;
        if (!previous || previous.group !== next.group) {
          await send(next);
        } else {
          const { group, percent, values } = next;
          if (previous.percent !== percent) {
            await send({ type: 'send', frame: { type: 'dimmer', group, percent } });
            if (generation !== this.generation) return;
            this.sent = { ...previous, percent };
            if (this.desired) continue;
          }
          if (values.some((value, i) => value !== previous.values[i])) {
            await send({ type: 'send', frame: { type: 'rgbw', group, values } });
          }
        }
        if (generation !== this.generation) return;
        this.sent = next;
      }
    } catch (error) {
      this.sent = this.desired = undefined;
      throw error;
    } finally {
      this.busy = false;
    }
  }

  reset() {
    this.generation++;
    this.desired = this.sent = undefined;
  }
}
