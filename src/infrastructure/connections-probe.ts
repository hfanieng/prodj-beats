import type { EventEmitter } from 'node:events';

export class ConnectionsProbe<T> {
  private subscribers = 0;
  private nextCheck = 0;
  status: T | null = null;

  constructor(private readonly read: () => Promise<T>) {}

  observe(url: string | undefined, response: EventEmitter) {
    const query = new URLSearchParams(url?.split('?')[1]);
    if (query.get('view') !== 'connections') return;
    this.subscribers++;
    response.once('close', () => {
      this.subscribers--;
      if (!this.subscribers) this.status = null;
    });
  }

  async refresh(now: number) {
    if (!this.subscribers || now < this.nextCheck) return;
    this.nextCheck = Infinity;
    const status = await this.read();
    if (this.subscribers) this.status = status;
    this.nextCheck = now + 5000;
  }
}
