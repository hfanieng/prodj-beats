import { useEffect, useState } from 'preact/hooks';

export type MonitorView = 'home' | 'decks' | 'lighting' | 'dmx' | 'connections';

export default function MonitorNav({ view }: { view: MonitorView }) {
  const [query, setQuery] = useState('');
  // Static pages share the same header. Carry source selection through navigation.
  useEffect(() => {
    const syncQuery = () => setQuery(window.location.search);
    syncQuery();
    window.addEventListener('popstate', syncQuery);
    return () => window.removeEventListener('popstate', syncQuery);
  }, []);
  return (
    <nav class="monitor-nav" aria-label="Monitor-Ansichten">
      {view === 'home' && <a href="/" aria-current="page">Start</a>}
      <a href={`/decks/${query}`} aria-current={view === 'decks' ? 'page' : undefined}>Decks</a>
      <a href={`/lighting/${query}`} aria-current={view === 'lighting' ? 'page' : undefined}>Lighting</a>
      <a href={`/dmx/${query}`} aria-current={view === 'dmx' ? 'page' : undefined}>DMX Control</a>
      <a href={`/connections/${query}`} aria-current={view === 'connections' ? 'page' : undefined}>Connections</a>
    </nav>
  );
}
