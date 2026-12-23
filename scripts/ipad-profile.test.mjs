import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GET } from '../src/pages/prodj.mobileconfig.ts';

test('iPad profile contains only a removable fullscreen shortcut to the local decks', async () => {
  const response = await GET();
  assert.equal(response.headers.get('Content-Type'), 'application/x-apple-aspen-config');
  const xml = await response.text();
  assert.equal(response.headers.get('Content-Length'), String(Buffer.byteLength(xml)));
  assert.match(response.headers.get('Content-Disposition'), /inline; filename="prodj\.mobileconfig"/);
  for (const page of ['public/ipad-start.html', 'src/pages/ipad.astro']) {
    assert.ok(readFileSync(page, 'utf8').includes('href="/prodj.mobileconfig"'));
  }
  const types = [...xml.matchAll(/<key>PayloadType<\/key>\s*<string>([^<]+)<\/string>/g)];
  assert.deepEqual(types.map(match => match[1]), ['Configuration', 'com.apple.webClip.managed']);
  assert.ok(xml.includes('<key>FullScreen</key><true/>'));
  assert.ok(xml.includes('<key>IsRemovable</key><true/>'));
  assert.ok(xml.includes('<key>PayloadRemovalDisallowed</key><false/>'));
  const url = xml.match(/<key>URL<\/key>\s*<string>([^<]+)<\/string>/)[1];
  assert.equal(new URL(url).pathname, '/ipad/');
  assert.ok(readFileSync('public/ipad-start.html', 'utf8').includes(url));
  assert.ok(xml.includes(readFileSync('public/apple-touch-icon.png', 'base64')));
});
