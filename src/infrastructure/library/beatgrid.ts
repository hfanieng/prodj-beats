import type { DatabaseSync } from 'node:sqlite';
import type { BeatPoint } from '../../domain/osc-comparison';

export function readBeatgrid(db: DatabaseSync, id: number) {
  const row = db.prepare('SELECT encoding,data,beat_count FROM beatgrids WHERE track_id=?').get(id);
  if (!row) return null;
  if (row.encoding !== 'PQTZ-BE-8' || !(row.data instanceof Uint8Array) ||
      row.data.length !== Number(row.beat_count) * 8 || !row.data.length) throw new Error('Invalid grid');
  const data = Buffer.from(row.data);
  const grid: BeatPoint[] = [];
  for (let i = 0; i < data.length; i += 8) {
    const barBeat = data.readUInt16BE(i), ms = data.readUInt32BE(i + 4);
    if (barBeat < 1 || barBeat > 4 || !data.readUInt16BE(i + 2) || ms <= (grid.at(-1)?.ms ?? -1)) {
      throw new Error('Invalid beat');
    }
    grid.push({ ms, barBeat });
  }
  return grid;
}
