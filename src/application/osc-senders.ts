const presenceMs = 5000;
const transportMs = 1500;

/** One djay session uses one sender. Other OSC sources can be observed independently. */
export class OscSenders {
  private readonly senders = new Map<string, { djayAt: number | null; transportAt: number | null; seenAt: number }>();
  private selectedAddress: string | null = null;

  get selected() { return this.selectedAddress; }

  observe(address: string, ms: number, djay: boolean, transport = false) {
    const previous = this.senders.get(address);
    this.senders.set(address, {
      djayAt: djay ? ms : previous?.djayAt ?? null,
      transportAt: transport ? ms : previous?.transportAt ?? null,
      seenAt: ms
    });
    this.expireSelection(ms);
    // Mixer updates can continue while another sender is supplying the deck data.
    const activeTransport = this.selectedAddress === null ? null : this.senders.get(this.selectedAddress)?.transportAt;
    if (djay && (this.selectedAddress === null || (transport && (activeTransport == null || ms - activeTransport >= transportMs)))) {
      this.selectedAddress = address;
    }
    return djay && address === this.selectedAddress;
  }

  select(address: string, now: number) {
    const last = this.senders.get(address)?.djayAt;
    if (last == null || now - last >= presenceMs) return false;
    this.selectedAddress = address;
    return true;
  }

  expireSelection(now: number) {
    if (this.selectedAddress === null) return;
    const last = this.senders.get(this.selectedAddress)?.djayAt;
    if (last == null || now - last >= presenceMs) this.selectedAddress = null;
  }

  snapshot(now: number) {
    for (const [address, { seenAt }] of this.senders) {
      if (now - seenAt >= presenceMs) this.senders.delete(address);
    }
    return [...this.senders].map(([address, { djayAt, seenAt }]) => ({
      address, seenAt, djay: djayAt !== null && now - djayAt < presenceMs
    }));
  }
}
