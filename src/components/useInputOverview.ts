import { useEffect, useState } from 'preact/hooks';
import type { InputOverview } from '../application/input-status';

export function useInputOverview(discover = false) {
  const [overview, setOverview] = useState<InputOverview | null>(null);
  useEffect(() => {
    const stream = new EventSource('/api/inputs/events' + (discover ? '?discover=1' : ''));
    stream.onmessage = ({ data }) => {
      try {
        const value = JSON.parse(data);
        setOverview(value?.inputs?.['prodj-link'] && value.inputs['djay-osc'] ? value : null);
      } catch { setOverview(null); }
    };
    stream.onerror = () => setOverview(null);
    return () => { stream.onmessage = stream.onerror = null; stream.close(); };
  }, [discover]);
  return overview;
}
