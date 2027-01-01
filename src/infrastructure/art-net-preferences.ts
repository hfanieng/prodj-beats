import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { z } from 'zod';
import { artNetUniverseSchema } from '../domain/art-net-discovery';
import { isArtNetUnicastAddress } from './lighting-output';

const target = z.object({
  name: z.string().min(1),
  address: z.string().refine(isArtNetUnicastAddress),
  universe: artNetUniverseSchema
});
export const artNetPreferencesSchema = z.object({
  enabled: z.boolean(),
  targets: z.array(target).max(2).refine(items => new Set(items.map(item => item.universe)).size === items.length)
});
type Preferences = z.infer<typeof artNetPreferencesSchema>;

export function readArtNetPreferences(path: string, fallback: Preferences, warn: (message: string) => void): Preferences {
  try {
    return artNetPreferencesSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return fallback;
    warn('[Art-Net] Gespeicherte DMX-Ausgabe konnte nicht geladen werden.');
    return { enabled: false, targets: fallback.targets };
  }
}

export function saveArtNetPreferences(path: string, preferences: Preferences, warn: (message: string) => void) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeFileSync(temporary, JSON.stringify(artNetPreferencesSchema.parse(preferences)) + '\n', { flag: 'wx', mode: 0o600 });
    renameSync(temporary, path);
    return true;
  } catch {
    try { rmSync(temporary, { force: true }); } catch { /* The previous state remains on disk. */ }
    warn('[Art-Net] DMX-Ausgabe konnte nicht lokal gespeichert werden.');
    return false;
  }
}
