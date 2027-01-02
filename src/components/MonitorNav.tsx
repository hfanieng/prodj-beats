import { useEffect, useState } from 'preact/hooks';

export type MonitorView = 'home' | 'decks' | 'library' | 'lyrics' | 'artwork' | 'lighting' | 'dmx' | 'connections' | 'osc' | 'fixtures' | 'rigs' | 'apelights';

export default function MonitorNav({ view }: { view: MonitorView }) {
  const [query, setQuery] = useState('');
  // Static pages share the same header. Carry source selection through navigation.
  useEffect(() => {
    const syncQuery = () => {
      if (view !== 'library') {
        setQuery(window.location.search);
        return;
      }
      const params = new URLSearchParams(window.location.search);
      params.delete('track');
      setQuery(params.size ? `?${params}` : '');
    };
    syncQuery();
    window.addEventListener('popstate', syncQuery);
    return () => window.removeEventListener('popstate', syncQuery);
  }, [view]);
  return (
    <nav class="monitor-nav" aria-label="Monitor-Ansichten">
      <a href={`/decks/${query}`} aria-current={view === 'decks' ? 'page' : undefined}>Decks</a>
      <a href={`/library/${query}`} aria-current={view === 'library' ? 'page' : undefined}>Library</a>
      <a href={`/lyrics/${query}`} aria-current={view === 'lyrics' ? 'page' : undefined}>Lyrics</a>
      <a href={`/artwork/${query}`} aria-current={view === 'artwork' ? 'page' : undefined}>Artwork</a>
      <a href={`/lighting/${query}`} aria-current={view === 'lighting' ? 'page' : undefined}>Lighting</a>
      <a href={`/dmx/${query}`} aria-current={view === 'dmx' ? 'page' : undefined}>DMX Control</a>
      <a href={`/connections/${query}`} aria-current={view === 'connections' ? 'page' : undefined}>Connections</a>
      <a href={`/osc/${query}`} aria-current={view === 'osc' ? 'page' : undefined}>OSC</a>
      <a href={`/fixtures/${query}`} aria-current={view === 'fixtures' ? 'page' : undefined}>Fixtures</a>
      <a href={`/rigs/${query}`} aria-current={view === 'rigs' ? 'page' : undefined}>Rigs</a>
    </nav>
  );
}
