import { useEffect, useState } from 'preact/hooks';

export type MonitorView = 'home' | 'decks' | 'library' | 'lyrics' | 'lighting' | 'dmx' | 'connections' | 'fixtures' | 'rigs' | 'apelights';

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
      <a href={`/decks/${query}`} aria-current={view === 'decks' ? 'page' : undefined}>Decks</a>
      <a href={`/library/${query}`} aria-current={view === 'library' ? 'page' : undefined}>Library</a>
      <a href={`/lyrics/${query}`} aria-current={view === 'lyrics' ? 'page' : undefined}>Lyrics</a>
      <a href={`/lighting/${query}`} aria-current={view === 'lighting' ? 'page' : undefined}>Lighting</a>
      <a href={`/dmx/${query}`} aria-current={view === 'dmx' ? 'page' : undefined}>DMX Control</a>
      <a href={`/connections/${query}`} aria-current={view === 'connections' ? 'page' : undefined}>Connections</a>
      <a href={`/fixtures/${query}`} aria-current={view === 'fixtures' ? 'page' : undefined}>Fixtures</a>
      <a href={`/rigs/${query}`} aria-current={view === 'rigs' ? 'page' : undefined}>Rigs</a>
    </nav>
  );
}
