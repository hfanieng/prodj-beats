import { useEffect, useState } from 'preact/hooks';
import type { InputOverview } from '../application/input-status';
import type { ConnectionCommand } from '../domain/connection-command';

export async function selectConnection(command: ConnectionCommand, signal?: AbortSignal) {
  const response = await fetch('/api/connections/select', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(command), signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(3500)]) : AbortSignal.timeout(3500)
  }).catch(() => { throw new Error('Der Server ist nicht erreichbar.'); });
  if (response.status === 404) throw new Error('Diese Verbindung wurde nicht mehr erkannt.');
  if (!response.ok) throw new Error('Verbindung konnte nicht übernommen werden. Prüfe den Status und das Serverprotokoll.');
}

export function useInputOverview(view?: 'connections') {
  const [overview, setOverview] = useState<InputOverview | null>(null);
  useEffect(() => {
    const url = view === 'connections' ? '/api/inputs/events?view=connections' : '/api/inputs/events';
    let stream: EventSource;
    let retry: number | undefined;
    function open() {
      stream = new EventSource(url);
      stream.onmessage = ({ data }) => {
        try {
          const value = JSON.parse(data);
          setOverview(value?.inputs?.['prodj-link'] && value.inputs['djay-osc'] ? value : null);
        } catch { setOverview(null); }
      };
      stream.onerror = () => {
        setOverview(null);
        // CONNECTING uses the browser's own retry. CLOSED needs a fresh source.
        if (stream.readyState === EventSource.CLOSED) {
          stream.onerror = null;
          retry = window.setTimeout(open, 1500);
        }
      };
    }
    open();
    return () => {
      window.clearTimeout(retry);
      stream.onmessage = stream.onerror = null;
      stream.close();
    };
  }, [view]);
  return overview;
}
