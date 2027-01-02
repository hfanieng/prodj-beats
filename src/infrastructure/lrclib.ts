import { parseLrc, type LrcLine, type LrcParseResult } from '../domain/lrc';
import { lrcDurationToleranceMs, matchLrc, normalizeLyricsField, type TrackIdentity } from '../domain/lrc-match';

type FetchLike = typeof fetch;
type LrcCandidate = Extract<LrcParseResult, { status: 'ready' }>;
type LrclibLookup = { status: 'matched'; lines: readonly LrcLine[] } | { status: 'ambiguous' | 'not-found' };
type LrclibLookupById = { status: 'matched'; id: number; file: LrcCandidate } | { status: 'not-found' };

type LrclibOptions = {
  fetch?: FetchLike;
  signal?: AbortSignal;
  userAgent?: string;
};

type LrclibByIdOptions = LrclibOptions & { onJson?: (payload: unknown) => void };

const defaultUserAgent = 'ProDJ Beats Lyrics/0.1 (+https://github.com/02-solarcs/prodj-beats)';
const searchUrl = 'https://lrclib.net/api/search';
const metadataSearchUrl = 'https://lrclib.net/api/v2/search';
const getByIdUrl = 'https://lrclib.net/api/get';

function normalizeString(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

function durationToMs(value: unknown): number | undefined {
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds <= 0) return;
  const milliseconds = Math.round(seconds * 1000);
  return Number.isSafeInteger(milliseconds) ? milliseconds : undefined;
}

function candidate(record: unknown, preferSignature = false): LrcCandidate | null {
  if (!record || typeof record !== 'object') return null;
  const data = record as Record<string, unknown>;
  const syncedLyrics = normalizeString(data.syncedLyrics);
  if (!syncedLyrics) return null;
  const parsed = parseLrc(syncedLyrics);
  if (parsed.status !== 'ready') return null;
  const signature = {
    title: normalizeString(data.trackName) || undefined,
    artist: normalizeString(data.artistName) || undefined,
    album: normalizeString(data.albumName) || undefined,
    durationMs: durationToMs(data.duration)
  };
  const primary = preferSignature ? signature : parsed.metadata;
  const fallback = preferSignature ? parsed.metadata : signature;
  return {
    status: 'ready',
    metadata: {
      title: primary.title ?? fallback.title ?? '',
      artist: primary.artist ?? fallback.artist ?? '',
      album: primary.album ?? fallback.album ?? '',
      durationMs: primary.durationMs ?? fallback.durationMs
    },
    lines: parsed.lines
  };
}

function sanitizeId(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) return null;
  return value;
}

async function fetchLrclib(path: string, options: LrclibOptions) {
  const userAgent = options.userAgent?.trim() || defaultUserAgent;
  const fetchLyrics = options.fetch ?? fetch;
  const timeout = AbortSignal.timeout(3000);
  return fetchLyrics(path, {
    headers: { 'User-Agent': userAgent },
    signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout
  });
}

// Ignore release separators, retaining edition names and all other words.
const releaseKey = (name: string) => normalizeLyricsField(name).replace(/[.:∶\p{Pd}]+/gu, ' ')
  .replace(/\s+/gu, ' ').trim();

export async function matchLrclibId(track: TrackIdentity, options: LrclibOptions = {}):
  Promise<{ status: 'matched'; id: number } | { status: 'ambiguous' | 'not-found' } |
    { status: 'unavailable'; retryAfterMs?: number }> {
  const title = normalizeString(track.title);
  const artist = normalizeString(track.artist);
  const album = normalizeString(track.album);
  if (!title || !artist || !album || !track.duration || !Number.isSafeInteger(track.duration) || track.duration <= 0)
    return { status: 'not-found' };

  const query = new URLSearchParams({ track_name: title, artist_name: artist, album_name: album });
  let payload: unknown;
  try {
    const response = await fetchLrclib(`${metadataSearchUrl}?${query}`, options);
    if (!response.ok) {
      const retryAfter = response.headers.get('Retry-After')?.trim();
      if (response.status === 429 || (response.status === 503 && retryAfter)) {
        const delay = retryAfter && /^\d+$/.test(retryAfter)
          ? Number(retryAfter) * 1000 : Date.parse(retryAfter ?? '') - Date.now();
        return { status: 'unavailable', retryAfterMs: Number.isSafeInteger(delay) ? Math.max(0, delay) : 60_000 };
      }
      return { status: 'unavailable' };
    }
    payload = await response.json();
  } catch { return { status: 'unavailable' }; }
  if (!Array.isArray(payload)) return { status: 'unavailable' };

  const exact = new Set<number>();
  const nearby = new Set<number>();
  const titleKey = normalizeLyricsField(title);
  const artistKey = normalizeLyricsField(artist);
  const albumKey = releaseKey(album);
  for (const row of payload) {
    if (!row || typeof row !== 'object') continue;
    const id = sanitizeId(row.id);
    const duration = typeof row.duration === 'number' ? durationToMs(row.duration) : undefined;
    if (!id || duration === undefined || normalizeLyricsField(normalizeString(row.trackName)) !== titleKey ||
        normalizeLyricsField(normalizeString(row.artistName)) !== artistKey ||
        releaseKey(normalizeString(row.albumName)) !== albumKey) continue;

    const difference = Math.abs(duration - track.duration);
    if (difference === 0) exact.add(id);
    else if (difference <= lrcDurationToleranceMs) nearby.add(id);
  }
  const ids = exact.size > 0 ? exact : nearby;
  if (ids.size > 1) return { status: 'ambiguous' };
  const [id] = ids;
  return id === undefined ? { status: 'not-found' } : { status: 'matched', id };
}

export async function matchLrclibLrc(track: TrackIdentity, options: LrclibOptions = {}): Promise<LrclibLookup> {
  const title = normalizeString(track.title);
  const artist = normalizeString(track.artist);
  if (!title || !artist) return { status: 'not-found' };

  const query = encodeURIComponent(`${title} ${artist}`.trim());
  let response: Response;
  try {
    response = await fetchLrclib(`${searchUrl}?q=${query}`, options);
  } catch {
    return { status: 'not-found' };
  }
  if (!response.ok) return { status: 'not-found' };

  const payload = await response.json().catch(() => undefined);
  if (!Array.isArray(payload)) return { status: 'not-found' };
  const candidates = payload.map(entry => candidate(entry)).filter((entry): entry is LrcCandidate => entry !== null);
  const matched = matchLrc(track, candidates);
  if (matched.status === 'matched') return { status: 'matched', lines: matched.file.lines };
  return matched.status === 'ambiguous' ? { status: 'ambiguous' } : { status: 'not-found' };
}

export async function getLrclibLrcById(id: number, options: LrclibByIdOptions = {}): Promise<LrclibLookupById> {
  const sanitizedId = sanitizeId(id);
  if (!sanitizedId) return { status: 'not-found' };

  let response: Response;
  try {
    response = await fetchLrclib(`${getByIdUrl}/${sanitizedId}`, options);
  } catch {
    return { status: 'not-found' };
  }
  if (!response.ok && !options.onJson) return { status: 'not-found' };
  const payload = await response.json().catch(() => undefined);
  if (payload !== undefined) options.onJson?.(payload);
  if (!response.ok) return { status: 'not-found' };
  const file = candidate(payload, true);
  if (!file) return { status: 'not-found' };

  const payloadId = payload && typeof payload === 'object' ? sanitizeId((payload as Record<string, unknown>).id) : null;
  return { status: 'matched', id: payloadId ?? sanitizedId, file };
}
