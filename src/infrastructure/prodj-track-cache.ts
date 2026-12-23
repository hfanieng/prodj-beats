import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import alphatheta, { type CDJStatus, type Device, type MediaSlotInfo } from 'alphatheta-connect';
import { z } from 'zod';
import { structureEventSchema, trackEventSchema, waveformDataEventSchema } from '../domain/events';
import type { TrackAssets } from './prodj-deck-events';

const stored = z.object({
  metadata: trackEventSchema.shape.payload.omit({ player: true, source: true }),
  grid: z.array(z.object({ offset: z.number(), count: z.literal([1, 2, 3, 4]), bpm: z.number() })).min(1),
  structure: structureEventSchema.shape.payload.omit({ player: true, source: true, cachedBank: true }).optional(),
  waveform: waveformDataEventSchema.shape.payload.shape.data.unwrap().optional(),
  jpg: z.string().optional()
});

type ReadTrack = () => Promise<TrackAssets | null>;
type Probe = () => Promise<MediaSlotInfo>;

// A slot number and track ID alone can refer to an entirely different export.
function fingerprint(device: Device, info: MediaSlotInfo) {
  const date = info.createdDate.getTime();
  if (!info.name.trim() || !(date > 0) || info.totalBytes <= 0n || info.freeBytes > info.totalBytes ||
      info.trackCount <= 0 || info.tracksType !== alphatheta.TrackType.RB) return;
  return createHash('sha256').update(JSON.stringify([1, ...device.macAddr, info.deviceId, info.slot,
    info.name, date, String(info.totalBytes), String(info.freeBytes), info.trackCount, info.playlistCount,
    info.color, info.hasSettings])).digest('hex');
}

export class ProdjTrackCache {
  private db?: DatabaseSync;
  private readonly probes = new Map<string, Promise<string | undefined>>();
  private readonly pending = new Map<string, Promise<TrackAssets | null>>();

  constructor(path: string | URL) {
    try {
      this.db = new DatabaseSync(path);
      this.db.exec('CREATE TABLE IF NOT EXISTS tracks (key TEXT PRIMARY KEY, assets TEXT NOT NULL, saved INTEGER NOT NULL)');
    } catch {
      this.close();
      console.warn('[Pro DJ Link] Track-Cache nicht verfügbar · Live-Abfrage aktiv');
    }
  }

  close() {
    this.db?.close();
    this.db = undefined;
    this.pending.clear();
    this.probes.clear();
  }

  private async medium(device: Device, slot: number, probe: Probe) {
    const key = [device.id, ...device.macAddr, slot].join('.');
    const active = this.probes.get(key);
    if (active) return active;
    const request = probe().then(info => {
      if (info.deviceId === device.id && info.slot === slot) return fingerprint(device, info);
    }).catch(() => undefined);
    this.probes.set(key, request);
    try { return await request; }
    finally { this.probes.delete(key); }
  }

  async lookup(status: CDJStatus.State, device: Device | undefined, probe: Probe, read: ReadTrack) {
    const { trackSlot: slot, trackId, trackBPM, trackType } = status;
    const label = `[Pro DJ Link] Player ${status.deviceId} · Track ${trackId}`;
    if (!device || device.id !== status.trackDeviceId || trackType !== alphatheta.TrackType.RB ||
        (slot !== alphatheta.MediaSlot.SD && slot !== alphatheta.MediaSlot.USB)) return read();
    const medium = this.db ? await this.medium(device, slot, probe) : undefined;
    const key = JSON.stringify([medium ?? [...device.macAddr, device.id, slot], trackId, trackType, trackBPM]);
    const active = this.pending.get(key);
    if (active) return active;
    const cacheable = medium && trackBPM && trackBPM > 0;
    if (cacheable && this.db) {
      try {
        const row = this.db.prepare('SELECT assets FROM tracks WHERE key = ? AND saved > ?')
          .get(key, Date.now() - 7 * 86400000);
        if (row) {
          const assets = stored.parse(JSON.parse(String(row.assets)));
          if (assets.metadata.title && assets.metadata.tempo === trackBPM) {
            console.info(`${label} · SQLite-Treffer`);
            return assets;
          }
        }
      } catch { console.warn(`${label} · Track-Cache nicht lesbar`); }
    }
    console.info(`${label} · ${cacheable ? 'Cache-Miss' : 'ohne Cache'} · Live-Abfrage`);
    const request = read().then(assets => {
      if (!assets) return null;
      // Both decks share the optional reads. Never delay publication of the title for them.
      const extras = assets.extras?.() ?? Promise.resolve({});
      const result = { ...assets, extras: () => extras };
      if (cacheable && assets.metadata.title && assets.grid?.length && assets.metadata.tempo === trackBPM) {
        void extras.then(async data => {
          if (!this.db || await this.medium(device, slot, probe) !== medium || !this.db) return;
          const json = JSON.stringify(stored.parse({ ...assets, ...data }));
          this.db.prepare('INSERT OR REPLACE INTO tracks VALUES (?, ?, ?)').run(key, json, Date.now());
        }).catch(() => console.warn(`${label} · Track-Cache nicht aktualisiert`));
      }
      return result;
    });
    this.pending.set(key, request);
    // A stranded library request must not block later attempts after the deck deadline.
    const expire = () => { if (this.pending.get(key) === request) this.pending.delete(key); };
    const timer = setTimeout(expire, 20000);
    try { return await request; }
    finally { clearTimeout(timer); expire(); }
  }
}
