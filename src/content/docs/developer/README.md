---
title: Developer Notes
description: Architecture notes for the ProDJ Beats Astro app and Java bridge.
---

# Developer Notes

ProDJ Beats is split into a TypeScript application core and a Java bridge. The
core app owns event contracts, validation, state reduction and UI rendering. The
bridge owns ProDJ Link network integration and forwards normalized JSON events
over a local WebSocket endpoint.

## Event Flow

```mermaid
flowchart LR
  Hardware["ProDJ Link hardware"] --> Bridge["apps/bridge Java sidecar"]
  Bridge --> WebSocket["ws://127.0.0.1:8787/events"]
  Fixtures["Fixture replay"] --> Parser["EventParser + Zod schemas"]
  WebSocket --> Parser
  Parser --> Session["ProDjLinkSession"]
  Session --> Decks["DeckState snapshots"]
  Decks --> UI["Astro / Preact UI"]
```

## Core Classes

```mermaid
classDiagram
  class EventParser {
    +parse(input) ProDjLinkEvent
    +parseMany(input[]) ProDjLinkEvent[]
  }

  class ProDjLinkSession {
    -decks Map
    -parser EventParser
    -lastEvent ProDjLinkEvent
    -messages string[]
    +applyRaw(input) SessionSnapshot
    +apply(event) SessionSnapshot
    +snapshot() SessionSnapshot
  }

  class Deck {
    -state DeckState
    +snapshot() DeckState
    +updateDevice(event) void
    +updateBeat(event) void
    +updateTrack(event) void
    +updateStructure(event) void
    +updateArtwork(event) void
  }

  class BridgeMain {
    +main(args) void
  }

  class BeatLinkAdapter {
    +start() void
  }

  class BridgeWebSocketServer {
    +start() void
    +stop() void
  }

  EventParser --> ProDjLinkSession
  ProDjLinkSession "1" --> "1..*" Deck
  BridgeMain --> BeatLinkAdapter
  BridgeMain --> BridgeWebSocketServer
  BeatLinkAdapter --> BridgeWebSocketServer : publishes canonical events
```

## Canonical Event Envelope

All transport sources should emit the same shape:

```json
{
  "type": "beat",
  "version": 2,
  "ms": 1725728634353,
  "payload": {
    "beatWithinBar": 3,
    "trackBeat": 263,
    "master": true,
    "onAir": true,
    "player": 1,
    "tempo": 129.92
  }
}
```

The TypeScript schemas live in `src/domain/events.ts`. New live transport work
should adapt into that contract instead of adding UI-specific event shapes.

## Boundaries

- `src/domain`: pure TypeScript models, schemas and parser classes.
- `src/application`: session-level use cases and reducers.
- `src/infrastructure`: fixtures and future browser transport adapters.
- `apps/bridge`: Java sidecar for `beat-link` integration.
- `src/content/docs`: prepared documentation content for future Starlight pages.

## Bridge Notes

The Java bridge is intentionally buildable without vendored JARs. Runtime
dependencies belong in `apps/bridge/lib/` and are ignored by Git. This keeps the
repository cross-platform and avoids committing binary runtime artifacts.

The bridge can be checked without hardware:

```bash
npm run bridge:build
npm run bridge:run
```

Without `beat-link` JARs, the bridge starts and publishes a `sys` event that
explains the missing runtime dependencies.

### TypeScript receiver evaluation

[Issue #3](https://github.com/hfanieng/prodj-beats/issues/3) evaluates
[`alphatheta-connect`](https://github.com/chrisle/alphatheta-connect) on the
XDJ-XZ. The upstream [all-in-one notes](https://github.com/chrisle/alphatheta-connect/blob/main/docs/ALL_IN_ONE_UNITS.md)
map USB 1 to the protocol's SD slot and USB 2 to its USB slot. Start with
passive capture to observe traffic alongside the running Java bridge. It does
not bind the Pro DJ Link UDP ports or announce another player. The test below
compares traffic before the Java bridge exits and after a fresh passive start.

An isolated installation on macOS arm64 (MacBook Air M4, Node 26.5.0) found
two packaging problems in the published `alphatheta-connect@0.28.5`:

- The manifest contains `file:../` references to `metadata-connect` and
  `onelibrary-connect`. The initial install returned successfully, then the
  import failed. Adding the published `metadata-connect@1.2.2` and
  `onelibrary-connect@1.1.6` to the isolated project allowed it to import.
- The published bundle replaces the `cap` import with a Webpack missing-module
  stub. `cap@0.2.1` built and loaded using the installed Xcode macOS SDK, but
  `bringOnlinePassive` still failed. Restoring the native `require('cap')` in
  the isolated copy reached packet capture on the active Ethernet interface.
  macOS returned `Permission denied` for `/dev/bpf0`.

With capture permission on `en5` and Java running alongside it, a 12-second
TypeScript probe captured 26 datagrams on the announcement port, 35 on the
beat port and 128 on the status port. It recognized XDJ-XZ device IDs 1, 2 and
33 (mixer), decoded status for both decks and reported slot `2` (physical USB 1).
A separate 12-second Java reference run recognized the same devices and
reported `SD_SLOT` for deck 1, plus 16 live beat, 48 position, 88 master and
19 On-Air events. The TypeScript datagram counts group packets by destination
port and cannot be compared directly with Java's decoded event counts.

The TypeScript probe reported zero decoded On-Air events. In `0.28.5`,
`PassiveStatusEmitter` runs the On-Air decoder only on the adapter's status
stream (UDP 50002). The XDJ-XZ's standard
[Channels On Air packet](https://djl-analysis.deepsymmetry.org/djl-analysis/packets.html#_port_50001_packets)
is sent to UDP 50001, which the adapter routes to its beat stream. Track slot
USB 2, decoded beat and position semantics, and metadata still need hardware
verification on the Mac Studio.

The follow-up probe feeds only Channels On Air packets from UDP 50001 into
the existing library decoder and reports the active channels per mixer ID.
Synthetic packets verified the routing and the four- and six-channel formats.
With ChmodBPF, the live probe could open `en5` as the regular user. In the first
simultaneous 12-second run Java published 20 On-Air events while the TypeScript
decoder rejected all 20 captured On-Air datagrams. `cap` already subtracts the
eight-byte UDP header from its reported length. The library subtracted it a
second time, leaving 37 of the 45 bytes. The XDJ-XZ also sent subtype `0x02`
with declared length `0x0009`, while the library accepted subtype `0x00` and
required at least 46 bytes for the four-channel format.

After correcting both checks in the isolated test copy, another simultaneous
12-second run yielded 19 live On-Air events in each path. Both paths reported
channels 1 and 2 active throughout, and the passive probe identified mixer 33.
No fader transitions were observed in that window. The corrections are in the
test copy of the package.

A simultaneous 30-second test with manual fader moves produced 55 live On-Air
events and 12 state changes in each path. Both paths reported the same ordered
changes between `[1, 2]`, `[2]` and `[1]`. Local receive timestamps for the
matching changes differed by at most 1 ms. The restored Java event was excluded.

For the standalone check, the Java bridge was stopped with `SIGTERM`. The
shared starter also shut down Astro, and ports 8787 and 4325 were closed. From
three seconds after the bridge exited, the ongoing 24-second capture still
decoded status for both decks and 28 On-Air events. A fresh 12-second passive
capture later saw XDJ-XZ announcements for IDs 1, 2 and 33 and 16 beat packets,
with no decoded deck status or On-Air events. An additional 18-second capture
confirmed that no deck-status or On-Air datagrams arrived, while the XDJ-XZ
sent 27 announcements and 22 beat packets. The passive mode demonstrated
discovery and beat reception without Java. It has not demonstrated standalone
deck status or On-Air in this setup.

With Java still stopped, `alphatheta-connect@0.28.5` joined the XDJ-XZ network
on `en5` as virtual player 5. During the 18-second keep-alive run the active
receiver decoded 114 status events for deck 1 and 85 for deck 2. With the full
startup sequence it decoded 148 and 114 status events respectively in 24 seconds.
Deck 1 reported USB 1 (`2`), and both decks reported `isOnAir: true` in both
runs. A parallel passive capture of the same interface saw no mixer Channels
On Air datagrams on UDP 50001 in either run. The active status emitter produced
no mixer On-Air events. The per-deck flags and mixer channel events therefore
need separate comparisons.

Two subsequent 30-second active runs exercised the channel faders with Java
stopped. Deck 1 switched `true → false → true` while deck 2 remained `true`.
In the run focused on deck 2, its flag switched `false → true → false → true`
while deck 1 remained `true`. These flags reproduce the channel sets observed
in the earlier Java run (`[1, 2]`, `[2]` and `[1]`). The runs were recorded at
different times, so this comparison does not establish timing parity. No
separate mixer On-Air datagrams arrived on UDP 50001 in either active run.

A standalone active probe passed candidate `onAir` events through the existing
v2 parser and session. With fresh flags for both decks the probe reported
`[1, 2]`. Deliberately withholding deck 2 status from the evaluator while both
decks continued sending changed the result to `null` once the probe's two-second
freshness window expired. A fresh deck 2 report restored `[1, 2]`.

During a physical XDJ-XZ LAN disconnect the probe reported `null` about
1.9 seconds after the last deck status. The library then reported devices 1,
2 and 33 disconnected about 8.6 seconds after that last status. On reconnect
all three devices reappeared, and fresh flags for both decks restored `[1, 2]`.
The probe's freshness window was a test parameter. The deck flags cover those
two decks only. For the existing session-wide mixer contract, channels without
deck status remain unknown, and two inactive deck flags alone cannot establish
an empty mixer channel set.

A sequential wire comparison on `en5` captured the actual virtual player ID,
registration and keep-alive destinations, and XDJ-XZ mixer output. Java's
beat-link allocated player 3. It broadcast its 54-byte keep-alives and received
52 mixer On-Air broadcasts on UDP 50001, including changes between `[1, 2]`,
`[2]` and `[1]`. After Java stopped, an eight-second control capture saw
XDJ-XZ announcements with no deck status or mixer On-Air packets.

TypeScript then joined as player 3 with the full startup sequence. It sent
registration and 55-byte keep-alives by unicast to the XDJ-XZ. Two independent
30-second runs received 50 and 49 mixer On-Air broadcasts respectively, as
well as status for both decks. The tested mixer state stayed at `[1, 2]` in
both TypeScript runs. The UDP 50001 probe decoded the mixer events. The active
library status emitter published zero mixer On-Air events. Earlier runs with
player 5 emitted no mixer On-Air packets from the XDJ-XZ. The change to
player 3 also changes keep-alive bytes, so this comparison establishes a
working configuration with player 3 and full startup. Isolating the effective
registration field and comparing TypeScript mixer transitions remain open.

The installed packages `alphatheta-connect@0.28.5`, `cap@0.2.1`,
`metadata-connect@1.2.2`, `onelibrary-connect@1.1.6` and the unbuilt
`better-sqlite3-multiple-ciphers@12.11.1` declare MIT. Their license notices
must be retained when redistributed. The resolved npm manifests also declare
ISC, Apache-2.0, BSD-3-Clause, 0BSD and dual-license choices for
`expand-template` and `rc`. Check notices for the final dependency tree and
any bundled native code if the library is adopted. The test packages are
installed outside the project manifests for the earlier packet captures.

The opt-in TypeScript dev receiver exposes the same loopback WebSocket endpoint
as Java (`127.0.0.1:8787/events`). It waits for the XDJ-XZ decks and mixer, joins
as player 3 with full startup, and uses a shared UDP 50001 socket for mixer
broadcasts. The adapter checks the announced mixer's address and republishes
the complete v2 channel set. Device loss and five seconds without a mixer report
publish `channels: null`. A valid report with all channel flags off publishes
`channels: []`. New clients receive recent state with `restored: true`.

The pilot depends on `alphatheta-connect` and `ws` (both MIT). npm overrides
resolve the published package's two `file:` dependencies to the tested registry
versions. Packet reception uses `node:dgram`, independent of the optional `cap`
module and the previous bundle fixes. Java remains the default receiver.

A hardware run through the normal Astro `/events` proxy received 52 fresh v2
On-Air reports in 30 seconds. The session saw `[1, 2] → [2] → [1, 2] → [1]`.
A new WebSocket client received `[1]` with `restored: true`. When both channels
were active again, Safari Decks showed `CH 1, CH 2`, matching the current v2 report.

The TypeScript receiver also maps XDJ-XZ deck status and beat impulses to v2.
It associates a beat impulse with the matching bar position in a recent status
packet. It publishes `trackBeat: null` if that status is unavailable. Track
identity uses the reported ID, media owner and slot. The receiver maps the
reported absolute beat through the current track's beat grid to publish a
position at beat resolution. It does not derive XDJ-XZ playhead position from
CDJ-3000 absolute-position packets. Track-scoped requests discard results after
an unload, change or reconnect.

On the XDJ-XZ, the expanded `/events` receiver delivered Deck 1 metadata and
artwork from USB 1, tempo master, absolute track beats and advancing beat-grid
positions. The loaded track's EXT file exposed a nested PSSI layout that
`alphatheta-connect@0.28.5` could not decode. A narrow parser handles that tag
and leaves the remaining sections to the library. Reading the real export after
the change recovered 32 phrases and 9740 samples of the v2 waveform envelope.
Rekordbox database reads use the native SQLite dependency. On the tested Mac
it built successfully with the SDK selected by `xcrun --sdk macosx --show-sdk-path`.
After restarting the receiver, a browser-proxy WebSocket received `structure`
and `waveformData` with `restored: true` for the same Deck 1 track on USB 1.
The v2 session accepted all 22 phrases and 4871 waveform samples at 50 ms for
the track loaded during this run.

A Deck 2 run delivered track metadata, cover art, 28 phrases, 7775 waveform
samples, beats and advancing position through `/events`. The deck reported media
owner 1 and `SD_SLOT`. The source-slot byte in the original XDJ-XZ packets was
`0x02`, matching the adapter output. The media owner's status reported the SD
slot present and the USB slot empty. The USB 2 case (`0x03`/`USB_SLOT`) remains
unverified on this setup.

## Version 2 event contract and lifecycle

- `beatWithinBar`: 1–4, or `null` when unknown. `trackBeat`: absolute 1-based
  track position, or `null`. Never substitute one for the other.
- A phrase's `startBeat` is an absolute 1-based beat; `beats` is its length.
  `Deck` computes the current phrase using the half-open interval
  `[startBeat, startBeat + beats)` and zero-based `progressBeats`.
- A loaded track has `source: { id, player, slot }`. `player` inside the source
  identifies the media owner, while the event's `player` identifies the playing
  deck. All three source fields define identity; titles do not.
- `track.payload.source: null` explicitly clears the loaded track (also used
  when metadata becomes unavailable). Track changes clear beat, structure and
  artwork; metadata refreshes for the same identity preserve them.
- Structure and artwork events require the matching source. Mismatching or older
  events are ignored. `art.payload.jpg: null` explicitly removes artwork.
- Device loss and transport disconnect clear all track-dependent state. Device
  loss retains the offline device label. A fresh connection receives retained
  bridge state in device/track/structure/art/beat order before new live events.
  Snapshot envelopes use the connection timestamp so cached metadata and assets
  form one coherent initial state rather than appearing stale on arrival.
- Version 1 logs are intentionally rejected: their `beat` field was ambiguous.
  Bridge and frontend must be updated together; use new version 2 recordings.
  Identity is scoped to the source media session; remounting different media
  with reused IDs needs an explicit unload/device-loss transition.

## Live and replay sources

`EventSource.subscribe(observer)` returns an unsubscribe function. Both
`WebSocketEventSource` and `ReplayEventSource` feed the same `observeSession`
parser/reducer path. The UI owns rendering only; socket lifecycle and replay
scheduling live in `src/infrastructure/event-sources.ts`.

- Default UI: same-origin `/events`, proxied by the dev server to the local
  bridge at `ws://127.0.0.1:8787/events`. Production hosting needs the same proxy.
- `http://localhost:4325/decks/?source=replay` uses built-in fixtures at recorded speed,
  without a bridge. Completion preserves the result; restarting resets state.
  The legacy link `/?source=replay` redirects to the same Decks view.
- `npm run fixture:replay`: synchronous fixture replay through that same path.
- `npm run fixture:replay -- /absolute/path/events.jsonl`: replay a version 2
  bridge recording. CLI replay does not wait between events.
- The replay adapter defaults to recorded timing; `speed=0` disables waiting.
  Unsubscribe cancels pending replay/reconnect timers and ignores late sockets.

Run `npm test`, `npm run check`, `npm run bridge:test` and `npm run build`.
Tests cover identity changes, stale assets, unload, disconnect/reconnect,
phrase boundaries, backwards seeks, source parity, timing and cancellation.
Bridge tests use synthetic callbacks and retained snapshots; they do not
establish physical player compatibility.


## Source selection and reception

The development server observes the bridge and djay OSC in separate sessions.
`/api/inputs/events` streams changes to their readiness and the configured
Art-Net source. Only the configured session feeds the sender. The landing
page links to `/decks/` and `/lighting/` with a per-tab `source` query parameter.

Bridge reconnect snapshots and retained OSC events carry optional
`restored: true` in the v2 envelope. Their timestamps support state restoration.
A fresh lighting indication requires a live beat within two seconds on the
current master or configured OSC lead, a known bar position and a synced
lighting state. Pause is shown separately. Bridge deck status expires after
seven seconds to allow for the five-second diagnostics cycle. OSC transport
expires after 1.5 seconds. Meter or fader traffic alone can indicate OSC
reception while the deck and lighting views are still waiting.

## Development process ownership

`npm run dev` / `npm start` use `scripts/dev.mjs` to run Astro in the foreground
and spawn the Java bridge directly. Logs are inherited by the same VS Code
terminal. `Ctrl+C`, Java startup failure, or bridge exit closes both services.
The shared `bridge-command.mjs` performs the build and classpath preparation;
`bridge:run` is only for standalone diagnostics. Agents reuse the user's
services and must not start their own instances for verification.


## Playback time

The optional v2 `position` event carries `{ player, source, positionMs }`.
The bridge starts beat-link `TimeFinder` and samples its `getTimeFor(player)`
position every 250 ms, including during pauses. It verifies the position's
beat-grid source against the loaded track before publishing. Unavailable
positions are `null`; time is never derived from current BPM or wall time in
the browser. Position is cleared with the track and retained in reconnect
snapshots. Live and replay use the same position reducer.

Playing time displays track position as `m:ss`. Remaining time is track duration
minus position, clamped at zero. The remaining value turns red at exactly
20,000 ms or less; unknown duration/position shows `-` without a warning.
This is remaining track content, not a pitch-adjusted wall-clock countdown.
The browser fixtures run for 32 beats across four phrases.


`position.payload.playbackStatus` optionally carries `playing`, `paused`,
`cued`, `ended`, `stopped`, or `unknown`. It is sampled from the latest
`CdjStatus`, guarded by track source identity, independently of beat packets
so a pause updates the UI too. Missing status stays unknown; it is not inferred
from an unchanged time. It clears on track change and disconnect. The UI shows
this track status next to device connectivity only when a track is loaded.

### Mixer status

The v2 `mixer` event comes from beat-link `MixerStatus` updates, separately from
player beats. Its payload contains `player` (logical mixer device number),
`bpm` (reported BPM divided by 100), `tempo` (effective BPM), `pitchPercent`,
`master`, `synced`, `beatWithinBar`, `beatMeaningful`, and `masterHandoff`
(target device number, or `null` when no handoff is reported). Unknown values
remain `null`; the BPM sentinel `65535` is not displayed as a tempo.

The monitor places mixer status in a third column after Players 1 and 2 and
stacks cards on small screens. Device announcements provide the name and LAN
address. Mixer device 33 is never rendered as a player deck. Status is cached
for WebSocket reconnects and cleared on device loss or transport disconnect.
Replay exercises the same parser and session reducer.

These values are not Beat FX settings. Tempo-master status does not identify
the selected FX channel, and a mixer beat marked non-meaningful is displayed
with its reliability flag rather than treated as a synchronized beat.

Mixer reception diagnostics use the existing beat-link update listener and VS Code
logs. The first decoded status per device/type reports the class, packet length
and source address. An announced device without any decoded status after 15
seconds is reported once, after services become ready. This distinguishes an
announcement from actual status reception; it cannot prove absence of packets
on the wire. Device loss clears the diagnostic markers.

`npm run bridge:test` uses the installed runtime JARs to pass a synthetic 56-byte
mixer packet through the real beat-link decoder and registered bridge listener.
This test opens no sockets and does not establish live XDJ-XZ packet reception.
A passive capture on the connected interface is needed to distinguish packets
not sent from packets rejected before listener delivery; macOS requires BPF
capture permissions (normally `sudo tcpdump`).

### Standard player number comparison

Before starting `VirtualCdj`, the bridge enables `setUseStandardPlayerNumber(true)`
and resets the requested device number to `0` (automatic allocation). beat-link
observes existing announcements, skips occupied numbers, and handles the claim
protocol. No fixed deck number is assigned: with decks 1 and 2 present, the
expected choice is 3 unless the mixer assigns another channel. If 1–4 are all
occupied, beat-link may choose a free nonstandard number; the registration log
marks this fallback, so it is not mistaken for a successful standard-number test.

The bridge does not enable its own status sending, sync, or tempo-master control.
The registration diagnostic reports the actual number, local address and
`isSendingStatus()` value. Changes require the user to restart the combined
`npm run dev` command in VS Code. Hardware reception of mixer status remains to
be verified after restart; number selection alone is not evidence of support.

Regression tests exercise the installed beat-link allocator with synthetic
announcements: occupied 1/2, occupied 1/2/3, all standard numbers occupied, and
all candidate numbers occupied. No discovery or virtual-player service is
started, and no socket is bound or used to send traffic.

### Channels on air

The bridge subscribes once to beat-link's existing `BeatFinder.addOnAirListener`.
The v2 `onAir` event contains `{ channels: [1, 2] }`, an empty array when no
channel is reported audible, or `null` when the state is unknown. Supported
channel numbers are 1–6, including the extended six-channel packet variant.
This describes reported mixer audibility, independently of deck playing/paused
state. It does not measure audio level.

The listener exposes only the channel set, not the source address or mixer
number. The event is therefore session-wide and displayed separately in the
Mixer column, without assigning it to a specific mixer. Missing `MixerStatus`
packets do not prevent on-air display. The UI shows `None` for an empty report
and `-` for unknown state.

Any device loss conservatively invalidates the channel set in the bridge cache
and emits an explicit unknown event. On-air callbacks are ignored while there
are no announced devices. Fresh reports restore state; browser transport loss
and session/replay reset also clear it. Timestamps reject older reports after
invalidation. New WebSocket subscribers receive the latest valid on-air state.

Tests cover the real beat-link decoder/listener path without starting services,
channel changes, silence, extended channel 6, device loss and cached reconnects,
as well as the shared live/replay reducer and transport disconnect handling.
Java changes require a user-controlled restart of `npm run dev` before hardware
verification.
