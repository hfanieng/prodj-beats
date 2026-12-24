import alphatheta, { type CDJStatus, type ConnectedProlinkNetwork, type Device, type Track, type WaveformHD } from 'alphatheta-connect';
import type { TrackAssets } from './prodj-deck-events';
import { separateSongStructure } from './prodj-extended-analysis';

export function waveformPeaks(frames: WaveformHD) {
  // Match the v2 envelope used by beat-link: peak per 50 ms from 150 frames/s.
  const count = Math.ceil(frames.length * 20 / 150);
  if (!count || count > 144000) return undefined;
  const heights = Array.from({ length: count }, (_, bin) => {
    const start = Math.ceil(bin * 150 / 20);
    const end = Math.min(frames.length, Math.ceil((bin + 1) * 150 / 20));
    let peak = 0;
    for (let frame = start; frame < end; frame++) peak = Math.max(peak, frames[frame].height);
    return Math.max(0, Math.min(31, Math.round(peak)));
  });
  return { sampleMs: 50 as const, heights };
}

async function extended(track: Track, device: Device | undefined, slot: number) {
  if (!device || !track.analyzePath || (slot !== alphatheta.MediaSlot.SD && slot !== alphatheta.MediaSlot.USB)) return null;
  const raw = await alphatheta.fetchFile({ device, slot, path: `${track.analyzePath}.EXT` });
  const { remainder, structure } = separateSongStructure(raw);
  const analysis = await alphatheta.loadAnlz(track, 'EXT', async () => remainder).catch(() => null);
  return { structure, waveformHd: analysis?.waveformHd };
}

// Bound optional requests independently of the already published metadata.
async function optionalAsset<T>(read: () => Promise<T>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const limit = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 3000); });
    return await Promise.race([read(), limit]);
  } catch { return null; }
  finally { clearTimeout(timer); }
}

// Create once after connect(). During startup alphatheta-connect 0.28.5
// stores only one resolver, so a second getter call would strand the first deck.
export function createTrackLookup(network: Pick<ConnectedProlinkNetwork, 'startupReady'>,
  read: (status: CDJStatus.State) => Promise<TrackAssets | null>) {
  const readyForQueries = network.startupReady;
  return async (status: CDJStatus.State) => {
    const start = performance.now();
    const label = `[Pro DJ Link] Player ${status.deviceId} · Track ${status.trackId}`;
    let stage = 'Anmeldung';
    const slow = setTimeout(() => console.info(`${label} · Warte seit 5 s auf ${stage}`), 5000);
    try {
      await readyForQueries;
      const ready = performance.now();
      stage = 'Datenbank und Beatgrid';
      const assets = await read(status);
      console.info(`${label} · Anmeldung ${Math.round(ready - start)} ms · Datenbank und Beatgrid ${Math.round(performance.now() - ready)} ms · ${assets ? 'Treffer' : 'kein Treffer'}`);
      return assets;
    } finally { clearTimeout(slow); }
  };
}

export async function loadProdjTrackAssets(db: ConnectedProlinkNetwork['db'], status: CDJStatus.State,
  device: Device | undefined): Promise<TrackAssets | null> {
  const lookup = { deviceId: status.trackDeviceId, trackSlot: status.trackSlot, trackType: status.trackType };
  const track = await db.getMetadata({ ...lookup, trackBPM: status.trackBPM, trackId: status.trackId });
  if (!track || track.id !== status.trackId) return null;

  const options = { ...lookup, track };
  // The XDJ may report the previous BPM together with a new export ID.
  const tempo = track.tempo > 1000 ? track.tempo / 100 : track.tempo;
  return {
    grid: track.beatGrid,
    metadata: {
      keyName: track.key?.name?.trim() || null,
      title: track.title || null, artist: track.artist?.name ?? null, album: track.album?.name ?? null,
      duration: Number.isFinite(track.duration) && track.duration >= 0 ? Math.round(track.duration * 1000) : null,
      tempo: Number.isFinite(tempo) && tempo > 0 ? tempo : null,
      year: track.year && Number.isInteger(track.year) && track.year > 0 ? track.year : null,
      cues: []
    },
    extras: async () => {
      const [analysis, thumbnail] = await Promise.all([
        optionalAsset(() => extended(track, device, status.trackSlot)),
        optionalAsset(() => db.getArtworkThumbnail(options))
      ]);
      const frames = analysis?.waveformHd ?? track.waveformHd;
      return {
        structure: analysis?.structure,
        waveform: frames ? waveformPeaks(frames) : undefined,
        jpg: thumbnail?.[0] === 0xff && thumbnail[1] === 0xd8 ? thumbnail.toString('base64') : undefined
      };
    }
  };
}
