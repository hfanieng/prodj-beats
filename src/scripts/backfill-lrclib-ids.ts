import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { backfillLrclibIds } from '../infrastructure/library/lrclib-backfill';
import { matchLrclibId } from '../infrastructure/lrclib';

const usage = 'npm run library:lrclib:backfill -- [--limit N] [--write]';

try {
  const { values } = parseArgs({ options: {
    limit: { type: 'string' }, write: { type: 'boolean' }, help: { type: 'boolean' },
  } });
  if (values.help) {
    console.log(`${usage}\nStandard ist Dry-Run. --write speichert eindeutige LRCLIB-IDs.`);
  } else {
    const limit = values.limit === undefined ? undefined : Number(values.limit);
    if (values.limit !== undefined && (!/^[1-9]\d*$/.test(values.limit) || !Number.isSafeInteger(limit))) {
      throw new Error('--limit erwartet eine positive ganze Zahl.');
    }
    const libraryPath = resolve(process.env.PRODJ_LIBRARY_PATH?.trim() || '.local/library.sqlite');
    const write = values.write === true;
    console.log(write ? 'LRCLIB-ID-Abgleich · Schreibmodus' : 'LRCLIB-ID-Abgleich · Dry-Run');
    const result = await backfillLrclibIds(libraryPath, {
      limit, write, log: console.log,
      lookup: track => matchLrclibId(track, { userAgent: process.env.PRODJ_LRCLIB_USER_AGENT }),
    });
    console.log(`Geprüft ${result.checked} von ${result.selected} · eindeutig ${result.matched} · offen ${result.open} · gespeichert ${result.saved}`);
    if (result.stopped) process.exitCode = 1;
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : 'LRCLIB-ID-Abgleich fehlgeschlagen.');
  console.error(usage);
  process.exitCode = 1;
}
