const presenceMs = 5000;

/** One djay session uses one sender. Other OSC sources can be observed independently. */
export class OscSenders {
  private readonly senders = new Map<string, { djayAt: number | null; seenAt: number }>();
  private selectedAddress: string | null = null;

  get selected() { return this.selectedAddress; }

  observe(address: string, ms: number, djay: boolean) {
    const previous = this.senders.get(address);
    this.senders.set(address, { djayAt: djay ? ms : previous?.djayAt ?? null, seenAt: ms });
    if (djay) this.selectedAddress ??= address;
    return djay && address === this.selectedAddress;
  }

  select(address: string, now: number) {
    const last = this.senders.get(address)?.djayAt;
    if (last == null || now - last >= presenceMs) return false;
    this.selectedAddress = address;
    return true;
  }

  snapshot(now: number) {
    for (const [address, { seenAt }] of this.senders) {
      if (now - seenAt >= presenceMs) this.senders.delete(address);
    }
    return [...this.senders].map(([address, { djayAt }]) => ({
      address, djay: djayAt !== null && now - djayAt < presenceMs
    }));
  }
}
