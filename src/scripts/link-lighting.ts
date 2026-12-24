import { linkLighting } from '../infrastructure/library/lighting';

const [target, cache, ...extra] = process.argv.slice(2);
if (!target || !cache || extra.length) {
  throw new Error('Usage: npm run library:lighting -- <library.sqlite> <lighting.sqlite>');
}
process.umask(0o077);
try {
  console.log(JSON.stringify(linkLighting(target, cache)));
} catch {
  console.error('Lighting link failed. Check library integrity, cache schema and source identities.');
  process.exitCode = 1;
}
