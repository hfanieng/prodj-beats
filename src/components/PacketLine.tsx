import type { PacketActivity } from '../application/input-status';

const clock = new Intl.DateTimeFormat('de-DE', { timeStyle: 'medium' });

export function PacketLine({ packet }: { packet?: PacketActivity | null }) {
  if (!packet) return <small class="packet-line">Kein Paket beobachtet</small>;
  const date = new Date(packet.at);
  const direction = packet.direction === 'rx' ? 'Empfangen' : 'Gesendet';
  return <small class="packet-line" title={`Letztes Paket · ${direction} · ${date.toLocaleString('de-DE')} · ${packet.kind}`}>
    <time dateTime={date.toISOString()}>{clock.format(date)}</time> · {direction} · {packet.kind}
  </small>;
}
