import { useState } from 'preact/hooks';
import type { InputOverview } from '../application/input-status';
import { selectConnection } from './useInputOverview';

const labels = {
  off: 'Aus', starting: 'Verbindung wird hergestellt …', waiting: 'Warte auf Live-Beats',
  muted: 'Ausgabe dunkel · DMX-Steuerung prüfen', playing: 'Beatsynchron',
  stopping: 'Vorheriger Modus wird wiederhergestellt …',
  error: 'Ausgabe oder Wiederherstellung fehlgeschlagen. Prüfe Kette und Serverprotokoll.'
};
const variants = { classic: 'Classic', smooth: 'Smooth', cascade: 'Cascade' };

export default function TwinklyOverview({ overview }: { overview: InputOverview | null }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const status = overview?.twinkly;
  const active = !!status && status.phase !== 'off' && status.phase !== 'error';
  const unavailable = !overview ? 'Keine Serververbindung' : !status ? 'Server neu starten'
    : !status.address ? 'Controller-IP in .env.local konfigurieren'
    : overview.sender !== 'prodj-link' ? 'Pro DJ Link als Live-Quelle erforderlich' : '';
  async function toggle(enabled: boolean) {
    setPending(true);
    setError('');
    try { await selectConnection({ type: 'twinkly', enabled }); }
    catch (reason) { setError((reason as Error).message); }
    finally { setPending(false); }
  }
  return <section class="connections-card" aria-labelledby="connections-twinkly">
    <h2 id="connections-twinkly">Twinkly</h2>
    <p>Pro DJ Link · Fanning{status?.address && ' · ' + status.address}</p>
    <label class="connection-check">
      <input type="checkbox" role="switch" checked={active}
        disabled={pending || status?.phase === 'stopping' || (!active && !!unavailable)}
        onChange={event => void toggle(event.currentTarget.checked)} />
      Beatsynchron steuern
    </label>
    <p role="status">{unavailable || (status && labels[status.phase])}
      {status?.phase === 'playing' && status.variant && ' · ' + variants[status.variant]}</p>
    {error && <p role="alert">{error}</p>}
  </section>;
}
