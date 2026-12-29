import { readLocalLrc } from '../infrastructure/local-lrc';

const source = await readLocalLrc();
if (source.status !== 'ready') {
  console.error(source.status === 'missing'
    ? 'LRC-Ordner fehlt. Lege .local/lyrics an oder setze PRODJ_LRC_DIR in .env.local.'
    : 'LRC-Ordner ist nicht lesbar. Prüfe PRODJ_LRC_DIR und die Zugriffsrechte.');
  process.exitCode = 1;
} else {
  const parsed = source.files.filter(file => file.status === 'ready');
  const timestamps = parsed.reduce((sum, file) => sum + file.lines.length, 0);
  const invalid = source.files.filter(file => file.status === 'invalid' || file.status === 'invalid-encoding').length;
  const unreadable = source.files.length - parsed.length - invalid;
  if (!source.files.length) console.log('Keine .lrc-Dateien im Ordner.');
  else console.log(`Gültige LRC-Dateien: ${parsed.length} · Zeitmarken: ${timestamps} · Ungültig: ${invalid} · Nicht lesbar: ${unreadable}`);
  if (invalid || unreadable) process.exitCode = 1;
}
