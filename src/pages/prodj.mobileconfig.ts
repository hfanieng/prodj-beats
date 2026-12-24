import { readFileSync } from 'node:fs';
import type { APIRoute } from 'astro';

// Bind the shortcut to the trusted LAN address, never to an incoming Host header.
const url = 'http://192.168.178.55:4325/ipad/';

export const GET: APIRoute = () => {
  const icon = readFileSync('public/apple-touch-icon.png', 'base64');
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>PayloadType</key><string>Configuration</string>
  <key>PayloadVersion</key><integer>1</integer>
  <key>PayloadIdentifier</key><string>local.prodjbeats.ipad</string>
  <key>PayloadUUID</key><string>69F0A13A-AAB2-4DC8-A8BB-D1C44B1045D1</string>
  <key>PayloadDisplayName</key><string>ProDJ Beats</string>
  <key>PayloadDescription</key><string>Ein entfernbarer Webclip für den XDJ-XZ im Vollbild. Ziel ${url}</string>
  <key>PayloadRemovalDisallowed</key><false/>
  <key>PayloadContent</key>
  <array>
    <dict>
      <key>PayloadType</key><string>com.apple.webClip.managed</string>
      <key>PayloadVersion</key><integer>1</integer>
      <key>PayloadIdentifier</key><string>local.prodjbeats.ipad.webclip</string>
      <key>PayloadUUID</key><string>19A95E0F-D2F0-4674-B328-479688ED5BD7</string>
      <key>PayloadDisplayName</key><string>ProDJ Beats</string>
      <key>Label</key><string>ProDJ Beats</string>
      <key>URL</key><string>${url}</string>
      <key>FullScreen</key><true/>
      <key>IsRemovable</key><true/>
      <key>Icon</key><data>${icon}</data>
    </dict>
  </array>
</dict>
</plist>`;
  if (import.meta.env?.DEV) console.info('[iPad] Vollbildprofil angefordert');
  return new Response(xml, { headers: {
    'Content-Length': String(Buffer.byteLength(xml)),
    'Content-Disposition': 'inline; filename="prodj.mobileconfig"',
    'Content-Type': 'application/x-apple-aspen-config',
    'Cache-Control': 'no-store'
  } });
};
