---
title: Developer Notes
description: Architecture notes for the ProDJ Beats Astro app and TypeScript receiver.
---

# Developer Notes

ProDJ Beats uses a TypeScript application core and a separate TypeScript receiver.
The core owns event contracts, validation, state reduction and UI rendering. The
receiver integrates Pro DJ Link and forwards normalized JSON events
over a local WebSocket endpoint.

## Event Flow

```mermaid
flowchart LR
  Hardware["ProDJ Link hardware"] --> Receiver["TypeScript receiver"]
  Receiver --> WebSocket["ws://127.0.0.1:8787/events"]
  Fixtures["Fixture replay"] --> Parser["EventParser + Zod schemas"]
  WebSocket --> Parser
  Parser --> Session["ProDjLinkSession"]
  Session --> Decks["DeckState snapshots"]
  Decks --> UI["Astro / Preact UI"]
  OSC["djay Pro OSC adapter"] --> Parser
  Decks --> Music["SessionSnapshot.music"]
  Music --> Leader["Leading deck"]
  Leader --> Lighting["LightingPreview / lightingFrame"]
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

  class ProdjDeckEvents {
    +status(packet, time) void
    +beat(packet, time) void
    +snapshot(time) DeckEvent[]
  }

  EventParser --> ProDjLinkSession
  ProDjLinkSession "1" --> "1..*" Deck
  ProdjDeckEvents ..> EventParser : publishes v2 events through WebSocket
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
- `scripts/prodj-link-receiver.ts`: TypeScript receiver and local WebSocket server.
- `src/content/docs`: prepared documentation content for future Starlight pages.

## TypeScript receiver

### Historical hardware evaluation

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

The TypeScript receiver exposes the established loopback WebSocket endpoint
(`127.0.0.1:8787/events`). It waits for the XDJ-XZ decks and mixer, joins
as player 3 with full startup, and uses a shared UDP 50001 socket for mixer
broadcasts. The adapter checks the announced mixer's address and republishes
the complete v2 channel set. Device loss and five seconds without a mixer report
publish `channels: null`. A valid report with all channel flags off publishes
`channels: []`. New clients receive recent state with `restored: true`.

The receiver depends on `alphatheta-connect` and `ws` (both MIT). npm overrides
resolve the published package's two `file:` dependencies to the tested registry
versions. Packet reception uses `node:dgram`, independent of the optional `cap`
module and the previous bundle fixes. It is the default receiver.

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

The switch to TypeScript was approved with the remaining hardware acceptance
deferred. The Cue/Loop runs on Deck 2 did not show a jump in `/events`; the
parallel packet capture in the second run showed only normal playback.
USB 2, cue jumps, loops, track changes and reconnection are still open for
the expanded live path. See [Issue #3](https://github.com/hfanieng/prodj-beats/issues/3).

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
  Receiver and frontend must be updated together; use new version 2 recordings.
  Identity is scoped to the source media session; remounting different media
  with reused IDs needs an explicit unload/device-loss transition.

## Lighting music

The session builds `music.decks` from the same accepted deck snapshots used
by the UI. `music.leader` references the selected deck or is null. Only a beat
event from that player can advance the pattern. Mixer channel reports remain
separate from per-deck on-air flags. Changing source, unloading a track or
disconnecting clears the associated assets through the existing deck reducer.
Replay preserves the original event source identity.

- A track source includes the media player, slot and ID. The playing deck can
  differ from the media player. OSC track IDs are local to the adapter.
- Beat within bar, absolute track beat, position, playback state, original BPM,
  live BPM and the master report are separate observations. The model never
  derives an absolute track beat from the OSC bar. Original and playback keys
  retain their respective representations and normalized Camelot labels.
- Current and upcoming phrases keep source, raw label, normalized kind and
  proposed role. Only contiguous structure phrases supply a timed transition.
  OSC announcements carry no assumed duration. A confirmed change offset and
  the previous beat peak belong only to their observed beat.
- Bank and waveform origins distinguish player data and SQLite enrichment.
  Immutable waveform arrays are shared. The beat peak and waveform energy
  describe different measurements. Missing energy stays null until rendering
  applies the neutral default.
- Preview and output use the existing pattern keys, beat gating and frame
  calculation. Offline OSC candidate matching and rolling grid comparisons
  cannot inject library assets or trigger live output.

### Phrase anticipation

Only accepted leader beats update `lighting.preparation`. The current and
upcoming sections use the same pattern mapping. Timed preparation requires
a single nonempty next phrase starting at the exclusive end of the current
one. It records that absolute start beat and the remaining beat count.
The last bar can hint at the next palette without changing emitters. A
missing beat cannot advance the hint beyond the current beat.

OSC leaves both timing fields null. The previous announcement affects
fade duration only when the current pattern matches on a confirmed downbeat.
The existing cue window remains independent. A seek or source change resets
preparation. Pause freezes the visible tint and cancels pending confirmation.
The normal two-beat fade remains available for unprepared changes.

### Camelot colors

The OSC adapter maps `song/key` to the v2 track field `keyName` while
`playback/key` remains a separate numeric position field. The latter takes
priority. Pro DJ Link uses the player or matched library key. The palette
order is an explicit bank, a recognized key, then the existing phrase colors.

The design maps Camelot number N to (N − 1) × 30° with base saturation
88% for A and 72% for B. Accents advance 60° for chorus and drop, otherwise
30°. Existing mood, phrase and energy adjustments still apply. The leader
samples the key on beat one and uses the existing two-beat color fade.
A crossfade samples the partner key on entry and subsequent lead downbeats.
Warm white remains a separate emitter.

### OSC crossfade

In automatic mode the adapter samples the fader on master beats. The optional
v2 master field `djayMix` carries both local track IDs, the outgoing deck and
directional progress. Replay consumes the recorded decisions. Sessions reject
the mix when the two playing OSC sources no longer match. The existing
`lightingFrame` blends palettes and truss gains, staggering RGB/white changes.
The partner contributes no independent clock or cue.

Optional `djayMix.leftFader` and `rightFader` values describe decks 1 and 2
regardless of sweep direction. A new sweep accepts observations younger than
1.5 seconds and retains each value across sparse updates. The adapter captures
the mix at the beat boundary before the section confirmation delay. Replay
uses that snapshot. Missing channels default to unity gain.

For the smooth crossfade fraction t, multiply (1 − t) and t by the outgoing
and incoming channel levels respectively. Their sum attenuates brightness
even without phrase information. For a known pair of phrases, the normalized
incoming share also weights the palette, truss gains and frequency response.
A zero sum leaves the output dark. Channel levels never elect a leader.

The incoming downbeat takes over at or beyond halfway. The return threshold
is 40%. A nearby outgoing pulse can wait up to the section confirmation window
to avoid advancing twice. The old frame remains available between the master
event and the confirmed beat. Fader freshness uses the transport timeout
(1.5 s). Manual overrides disable automatic blending. Older recordings without
mix context and Pro DJ Link keep the existing single-leader behavior.

### OSC identification

The recorder, offline comparison and live adapter share the full-title query
and metadata checks. Live identification uses direct deck observations without
reading the history. The optional `djayInput.decks[].matchGrade` in
`/api/lighting-output` exposes the grade only. Changes to original metadata
trigger reassessment. Only `strict` and `supplemented` with a unique library ID
can supply a live spectrum and beatgrid. Each deck drops its window when the match is lost.
Beat timing and section cues still come from djay. See the
[offline grades](../../../infrastructure/recordings/README.md#offline-track-identification).

### Live OSC beatgrid validation

The optional `djayInput.decks[].beatgrid` reports alignment on the track
timeline. A missing or damaged PQTZ grid leaves spectrum processing available.
Each playing deck interpolates crossings from OSC phase wraps when possible.
The first eight crossings establish a fixed pairing with the same rules as
the offline report. `ratio` counts djay beats per rekordbox beat.

The rolling Theil–Sen fit predicts each new crossing from the preceding
4–16 pairs. A residual above 40 ms, at least half a pair interval, or an
absolute slope above 5% invalidates the fit. Playback gaps over 250 ms,
stalls, seeks, loops, discontinuities, pause and identity changes restart
calibration. A new match never inherits a previous deck's history.

- `status` is `waiting`, `calibrating`, `validated`, `outside-grid`,
  `unsupported-ratio` or `unstable`. Validation requires eight paired beats.
  `pairs` counts the pairs retained, up to 16.
- Positive `offsetMs` means a later djay crossing. `errorMs` is observed
  minus predicted offset. `driftMsPerMinute` describes the local trend.
  `correctedPositionMs` maps the latest OSC sample onto the library timeline
  by inverting the fit. It stays null outside validated coverage.
- `barOffsetBeats` is (rekordbox beat within bar − djay beat within bar)
  modulo four. A value of 3 maps djay beat 1 to rekordbox beat 4.
  It requires eight consistent pairs at 1:1. Half and double tempo can
  validate timing while leaving this field null.

These diagnostics do not rewrite OSC positions, beat numbers, frequency
windows or lighting cues. They do not measure audio output latency.

### Frequency and energy

For matched tracks the library reduces PWV7 (mid, high, bass at 150 Hz)
to 50 ms RMS bins. Each band follows rises by 60% and falls by 20% per bin.
The nominal reference is 127. Values saturate at 255 after scaling to bytes.
The optional v2 field `structure.payload.library.spectrum` stores packed
`0xBBMMHH` values. OSC sends only a window of up to 30 bins in
`position.payload.spectrumWindow`. The current position and playback rate
select a bin. Missing or expired windows give unity gain.

The common frame applies 65% base gain, up to 15% for three-band RMS energy
and up to 20% for the local band. Bass gives way to mids over the first half
of each beat on the inner front pairs. The outer pairs follow mids and the
back truss follows highs. The truss fade also blends the two spectral gains.
Where broadband waveform data is unavailable, band energy can inform palette
selection. These relative levels do not measure mixer output.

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

Run `npm test`, `npm run check`, `npm run fixture:replay` and `npm run build`.
Tests cover identity changes, stale assets, unload, disconnect/reconnect,
phrase boundaries, backwards seeks, source parity, timing and cancellation.
Receiver tests use synthetic packets and retained snapshots. Hardware compatibility
is verified separately.


## Source selection and reception

The development server observes the bridge and djay OSC in separate sessions.
`/api/inputs/events` streams changes to their readiness and the configured
Art-Net source. Only Connections subscribes with `?view=connections`.
The server shares one Bluetooth check across these subscribers and stops
polling when the last one disconnects. Only the configured session feeds the sender. The source checkboxes
in Connections set separate `decksSource` and `lightingSource` query parameters.
The header carries those assignments between workspaces. Existing links can
still use the shared `source` query parameter. The Decks footer shows reception
and recognized players. Lighting shows tempo source and sync status in its
analysis and Art-Net output in its footer. Connections shows OSC deck status,
announced Pro DJ Link devices grouped by address, and Art-Net discovery, output
selection and monitoring. The landing page preserves the legacy
`/?source=replay` entry.

Bridge reconnect snapshots and retained OSC events carry optional
`restored: true` in the v2 envelope. Their timestamps support state restoration.
A fresh lighting indication requires a live beat within two seconds on the
current master or configured OSC lead, a known bar position and a synced
lighting state. Pause is shown separately. The receiver expires deck status after five seconds. The web session
also tracks the freshness of receiver diagnostics. OSC transport
expires after 1.5 seconds. Meter or fader traffic alone can indicate OSC
reception while the deck and lighting views are still waiting.

## Development process ownership

`npm run dev` / `npm start` run Astro and the TypeScript receiver in the
foreground through `scripts/dev.mjs`. Developers can set
`PRODJ_LINK_INTERFACE=en5` to use the Ethernet interface connected
to the XDJ-XZ when overriding discovery. By default, the receiver waits for an
XDJ-XZ announcement and joins after selection in Connections. Both processes log to the
same VS Code terminal. `Ctrl+C` or receiver failure closes both services.
Changes to the receiver require restarting the combined command. Use the
existing services for verification.

Use `npm run dev -- --osc-only` to keep rekordbox open. The same starter
runs Astro without spawning the receiver. It selects djay OSC for this
process, disables the bridge WebSocket and proxy, and keeps OSC recording
and Art-Net discovery available. Local environment files stay unchanged.

## Playback time

The receiver maps the absolute beat in the latest deck status to the loaded
track's beat grid. The v2 `position` event carries `positionMs: null` if either
value is unavailable. The UI shows elapsed and remaining track time as `m:ss`
and highlights known remaining time at or below 20 seconds. The receiver maps
the reported playback status separately to allow pause and cue updates between
beats. A loop maps to v2 `playing`. Track change, unload and loss clear the
track position, and reconnect snapshots use the same live and replay reducer.

## Mixer and On-Air

The XDJ-XZ announces its mixer as device 33. The receiver decodes the complete
On-Air channel set from packets on UDP 50001 and checks that the sender matches
the announced mixer. The report describes channel state independently of deck
playback and audio level. `[]` means all reported channels are off, and `null`
means the state is unknown. The UI shows `None` and `-` respectively.

Deck status supplies tempo-master information. The TypeScript receiver does
not publish separate v2 `mixer` status or target-deck handoffs. The parser and
session still support these fields for existing recordings.
