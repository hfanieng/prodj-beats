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
priority. Pro DJ Link uses the player or matched library key. The lighting
calculation uses a named bank when set. The default base palette uses a recognized key
or falls back to phrase colors. In the default scheme, four-bar blocks cycle
through base, red/yellow, base and green/blue. Breaks retain their warm-white look.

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

## Hardware test records and operational diagnostics

[User manual](../../../../docs/user-manual/README.md) · [Local lighting cache and import](../../../../data/README.md)

### Deutsch

#### TypeScript-Empfang am XDJ-XZ

Beide Decks, Mixer-On-Air, Beats, Beatgrid-Position und Track-Assets wurden im
TypeScript-Pfad über `/events` beobachtet. Die Hardware-Abnahme für USB 2,
Cue-Sprünge, Loops, Trackwechsel und Wiederverbindung steht noch aus. Separate
Mixer-Statusdaten und Masterübergaben bleiben für diesen Empfänger unbekannt.
Der [Prüfstand in Issue #3](https://github.com/hfanieng/prodj-beats/issues/3)
enthält die Messungen und den Beschluss zur Umstellung.

Beim XDJ-XZ zeigen die Logs die physischen Anschlüsse USB 1 und USB 2.
Intern bleiben die Protokollwerte `SD_SLOT` und `USB_SLOT` erhalten.
Beide Decks warten pro Verbindung auf dieselbe Anmeldung des virtuellen
Players. Sobald sie abgeschlossen ist, können beide ihre Tracks abfragen.
Das Vite-Log zeigt pro Deck Track-ID, USB-Port, Interpret und Titel sowie
Änderungen von Wiedergabestatus, Master und Tempo aus dem Sitzungszustand.
Der Empfänger meldet im selben Terminal SQLite-Treffer oder Live-Abfrage
und misst Anmeldung, Abfrage einschließlich Medienprüfung und Beatgrid sowie
die Datenbankübertragung ab dem ersten Datenblock.

Deckanzeige und Log verwenden die Live-BPM inklusive Pitch aus dem Status,
ersatzweise die Beat-BPM und zuletzt das Basistempo des Tracks. Beim Wechsel
wartet der Empfänger bei identischem Tempo auf eine Bestätigung außerhalb
des Lade- und Endzustands. Nach 1,5 s mit weiterlaufenden Statuspaketen
fragt er den Track auch ohne bestätigten BPM-Wert ab.

Der [lokale Track-Cache](../../../../data/README.md#track-cache) kann bei bekannten Tracks
die Übertragung der Exportdatenbank überspringen. Gleichzeitig angeforderte
identische Tracks teilen sich eine Abfrage. Ein kurzer Ladezustand mit derselben
Quelle startet keine zweite Abfrage. Bei Fehler oder nach 20 Sekunden Zeitlimit
sind bei fortlaufendem Status bis zu zwei Wiederholungen möglich.

Der Empfänger verwendet standardmäßig **Player 5** und startet mit
`fullStartup: false` direkt im Keep-Alive-Modus. Für einen Vergleich mit
Player 3 starte mit `PRODJ_LINK_PLAYER=3 npm run dev`. Die Bibliothek ändert
dabei auch die Anmeldepakete. Ein belegter Player ist nicht verfügbar.

Wenn Node die lokale MAC-Adresse maskiert, liest der Empfänger unter macOS
beim Verbinden einmalig die Adresse des gewählten Ethernet-Adapters mit
`ifconfig` aus. Die Meldung `player MAC: ifconfig` bestätigt das. Eine explizite
Angabe über `PRODJ_LINK_MAC` im Format `Interface=MAC` hat Vorrang.
Bei `placeholder` ist weiterhin eine Ersatzadresse im Einsatz. Ohne Deckstatus
erscheint nach 15 Sekunden eine Warnung.

Das Vite-Log zeigt für Pro DJ Link und Art-Net zuerst den Gerätenamen,
dann die MAC-Adresse (wenn bekannt), die IP und die Geräte-IDs bzw. Ports.
Die XDJ-XZ-MAC stammt aus der Ankündigung von Player 1. Player 2 und Mixer 33 melden eigene logische Adressen.
Der aktuelle Tempo-Master spielt für diese Zuordnung keine Rolle.

#### Entwicklungsstand · 14. November 2026

- **Musikalische Übergänge:** Bei bekannter, direkt anschließender Phrase wird
  das Licht auf den letzten vier Beats schrittweise zurückgenommen. Taktakzente
  unterscheiden ruhige Abschnitte, Strophe und Chorus; sie erkennen keine Drums.
- **Waveform und Farben:** Eine langsam geglättete Waveform-Energie moduliert
  Helligkeit und Farbwirkung. Die Standardpalette verteilt Rot, Grün und Blau
  über mehrere Phrasentypen; andere Lighting-Banken behalten ihre Farbwelt.
- **Replay und Prüfung:** Das synthetische Replay zeigt drei Phrasenwechsel in
  Echtzeit. 44 gezielte Farb-, Lighting- und Replay-Tests sowie Typprüfung und
  Diff-Prüfung bestanden lokal. Die neue Farbwirkung und Übergänge sind noch
  nicht visuell in Chrome oder an der Hardware bestätigt; Remote-CI wurde nicht
  geprüft. UDP-Versand bestätigt keinen Empfang.

#### Zuvor bestätigt · 20. Oktober 2026

- **Automatische Bank beim Laden:** Ein lesender Abgleich mit der lokalen
  rekordbox-Bibliothek und den zugehörigen Analysedateien ergänzt den SQLite-Cache.
  Bibliotheks-/Song-ID, exakte Metadaten und der vollständige Phrasen-Fingerabdruck
  sichern die Zuordnung. Nur eindeutige Treffer werden übernommen. Private
  Bibliotheks- und Cache-Dateien werden nicht mit dem Repository veröffentlicht.
- **Live-Übernahme bestätigt:** Nach einem automatischen Trackwechsel wurde
  `cool · SQLite cache (Player: default)` korrekt angezeigt. Ohne eindeutigen
  Treffer bleiben die vom Player gelieferten Daten maßgeblich.
- **Bankbasierte Lichtstimmungen:** Die Bank bestimmt jetzt die Grundpalette,
  Mood die Geschwindigkeit und Phrase die Inszenierung innerhalb dieser Farbwelt.
  Bei `mid · chorus · cool` bleibt der Refrain blau/violett, nutzt alle acht Spots
  und Gruppenwechsel. Ruhige Passagen erhalten weichere Akzente. Waveform-Energie
  verfeinert Helligkeit und Sättigung; Farbverschiebungen bleiben auf ±8 Grad
  begrenzt. Stilwechsel greifen auf Beat 1 und werden weich überblendet.
  Die Funktion wurde im lokalen Live-Aufbau bestätigt.
- **Hardwarepfad erprobt:** RGBW-16-Bit-Ausgabe über Showtec NET-2 und Ape Labs
  Connect funktioniert im lokalen Aufbau. Bildschirmfarben sind eine Annäherung;
  ein erfolgreicher UDP-Versand allein ist keine Empfangsbestätigung des Geräts.
- **Gemeinsame Verarbeitung geprüft:** Live, Replay, Vorschau und Ausgabe nutzen
  dieselbe Lighting-Logik. Letzter lokaler Prüfstand: **111 bestandene Node-/
  TypeScript-Tests**, erfolgreiche Java-Regression, Typprüfung und Build.
  Das ist ein lokaler Nachweis, keine Aussage über Remote-CI oder weitere Geräte.

**Grenzen:** Andere Gerätemodelle sind durch die XDJ-XZ-Tests nicht automatisch
validiert. Master-Level-Regler, Audiopegel und Beat-FX-Einstellungen werden am
XDJ-XZ derzeit nicht ausgelesen. On-Air bezeichnet den gemeldeten Kanalzustand,
keine Audiopegelmessung.

Die Ausgabe über den [RB-DMX1](../../../../docs/rb-dmx1/README.md) ruht. Connections
zeigt den USB-Status und den letzten Empfang einer HID-Anfrage an.
Der automatische Lesetest sendet keine Daten. `npm run rb-dmx1:check` bleibt ein separater
Test der DMX-Daten im Speicher.

#### Waveform-Empfang

Der TypeScript-Empfänger liest die Detail-Waveform aus den rekordbox-Analysedaten.
Er überträgt pro geladenem Track ein `waveformData`-Ereignis v2 mit
Track-Identität, `sampleMs: 50` und Höhenwerten von 0 bis 31. Waveform und
Position werden über dieselbe Track-Identität `{id, player, slot}` zugeordnet.

Die gemeinsame Live-/Replay-Verarbeitung erzeugt daraus eine positionsabhängige
Helligkeit: 80 ms Aufhell- und 350 ms Abklingzeit, feste Normalisierung auf die
Waveform-Skala und maximal 15 Prozentpunkte zusätzlicher Peak-Akzent. Der Faktor
liegt zwischen 20 und 100 Prozent und wird mit der bestehenden Spot-Intensität
multipliziert. Fehlende, fremde oder nicht unterstützte Waveforms sowie unbekannte
Positionen lassen das bisherige Lighting unverändert. Trackwechsel, Entladen und
Verbindungsverlust entfernen die zugehörigen Daten. Suchen im Track liest dieselbe
vorberechnete Hüllkurve; Tempoänderungen werden über die Positionsfortschreibung
berücksichtigt. Drei-Band-Waveforms sind für diese Helligkeitssteuerung noch nicht
unterstützt. Diese Werte beschreiben Track-Dynamik, keine Mixer-Ausgangspegel.
Die Ergänzung startet oder aktiviert keine Hardware-Ausgabe.

#### OSC-Aufzeichnung und Auswertung

Die folgenden Angaben beziehen sich auf den aufgezeichneten OSC-Datenstrom.

`.local/djay-osc.ndjson` enthält die redigierten OSC-Daten. Die private
`.local/djay-osc-analysis.sqlite` speichert Tracknamen, Metadaten und
Wiedergabezeiten je Deck im Klartext. Beide Dateien lokal halten.
Nach einem Neustart erkennt der Recorder eine bereits laufende Wiedergabe
an fortlaufender Position und passenden Beatwechseln. Er kennzeichnet den
beobachteten Beginn und lässt fehlende Trackdaten offen.
Die Ansicht `v_track_metadata` ergänzt fehlende Künstler- und Albumangaben
für neue Aufzeichnungen aus der lokalen Bibliothek und zeigt die Herkunft
je Feld. Die Live-Diagnose und `npm run osc:compare -- --matches` kennzeichnen
eindeutig bestätigte Ergänzungen als `supplemented`. Dafür müssen unter anderem
Originaltonart, Dauer und Originaltempo zum selben Eintrag passen.
Bei abweichendem Originaltempo kann ein eindeutiger Kandidat nach mindestens
32 zusammenhängenden Beatpaaren die Stufe `grid-verified` erreichen.
Die Freigabe gilt pro Deck und erlischt bei einer Unterbrechung oder
unzureichender Übereinstimmung. Für alle drei Stufen nutzt das Lighting die drei Frequenzbänder
und ihre relative Energie aus der PWV7-Analyse an der aktuellen OSC-Position.
Fehlen Analyse oder Position, bleibt die Frequenzanpassung neutral.
Der Server vergleicht je Deck die laufenden OSC-Beats mit
dem Beatgrid der Bibliothek. Unter `/api/lighting-output` zeigt
`djayInput.decks[].beatgrid` die driftkorrigierte Position und bei stabiler
1:1-Zuordnung den Taktversatz. Takt und Phrasen für das Licht kommen weiterhin
von djay.
Bei SQLite-Sperren puffert der Recorder bis zu 8.192 Deck-Aktualisierungen
und versucht automatisch erneut zu schreiben. Details stehen
bei den [OSC-Aufzeichnungen](../../../../src/infrastructure/recordings/README.md#djay-pro-osc).
Mit `npm run osc:compare` vergleichst du abgeschlossene Wiedergaben offline
mit Beatgrids und Phrasen der lokalen Bibliothek. Der Bericht vergleicht die
einmalige und die fortlaufende Driftkorrektur an denselben Beatpaaren.
Er zeigt getrennt, wie oft Phrasenklassen und mögliche Lichtrollen übereinstimmen.
Bei ungeklärten Wiedergaben prüft der Bericht zusätzlich, ob nach einer
BPM-Normalisierung ein eindeutiger Kandidat zum Beatgrid passt. Das Ergebnis
ändert weder die Zuordnung noch die Lichtsteuerung.
Für den privaten Detailbericht
verwende `npm run --silent osc:compare -- --json`.
Mit `npm run osc:compare -- --matches` prüfst du alle erfassten Tracks auf
eindeutige Kandidaten, vorläufige Zuordnungen und Konflikte.
Mit `npm run osc:compare -- --transitions` untersuchst du Überlappungen
und Crossfades der beiden Automix-Decks.

#### Entwicklungsbetrieb

Die Bridge bleibt auf den lokalen Rechner beschränkt und nutzt Port **8787**.
Der Browser verbindet sich über `/events`. Der Dev-Server leitet die
WebSocket-Verbindung an die Bridge weiter. Ein statischer Web-Build allein
liefert keine Live-Daten; ein Deployment benötigt zusätzlich die laufende Bridge
und einen entsprechenden WebSocket-Proxy.

Änderungen am Empfänger benötigen einen Neustart von `npm run dev`. Änderungen an der
Weboberfläche werden während der Entwicklung über HMR aktualisiert. Mehrere
Netzwerkadapter im selben Subnetz können die Adapterwahl und den Empfang
beeinflussen; die Bridge protokolliert ihre gewählte Adresse und Playernummer.

#### Entwicklung und Prüfung

```bash
npm test
npm run check
npm run fixture:replay
npm run build
```

Die Tests prüfen Eventvalidierung, Zustandswechsel, Live-/Replay-Verarbeitung
und den TypeScript-Empfänger. Anonymisierte Hardware-Aufzeichnungen mit dokumentierter
Herkunft liegen unter [recordings](../../../../src/infrastructure/recordings/README.md).
Diagnosewerte beschreiben beobachteten Empfang seit Verbindung/Geräterückkehr,
keine garantierte Aktualität. Erfolgreiche Fixtures ersetzen keine Hardwareprüfung.
Projektregeln stehen in [AGENTS.md](../../../../AGENTS.md) und
[.github/copilot-instructions.md](../../../../.github/copilot-instructions.md).

### English

#### TypeScript reception on the XDJ-XZ

Both decks, mixer On-Air, beats, beat-grid position and track assets were
observed through the TypeScript `/events` path. Hardware acceptance for USB 2,
cue jumps, loops, track changes and reconnection remains open. Separate mixer
status and master handoff data remain unknown for this receiver. The
[test record in Issue #3](https://github.com/hfanieng/prodj-beats/issues/3)
documents the measurements and the decision to switch.

#### Development progress · 14 November 2026

- **Musical transitions:** When a contiguous next phrase is known, the light is
  gradually reduced over the last four beats. Bar accents vary between calm
  sections, verses and choruses; they do not detect drums.
- **Waveform and colors:** Slowly smoothed waveform energy modulates brightness
  and color. The default palette distributes red, green and blue across several
  phrase types; other lighting banks retain their color families.
- **Replay and validation:** Synthetic replay shows three phrase transitions in
  real time. Forty-four targeted color, lighting and replay tests, type checking
  and diff checks passed locally. The new colors and transitions have not yet
  been visually verified in Chrome or on hardware; remote CI was not checked.
  UDP transmission does not confirm reception.

#### Previously verified · 20 October 2026

- **Automatic bank on track load:** A read-only comparison with the local
  rekordbox library and its analysis files populates the SQLite cache. Library/
  song IDs, exact metadata and the complete phrase fingerprint establish identity.
  Only unambiguous matches are used. Private library and cache files are not published
  with the repository.
- **Live enrichment verified:** After an automatic track change, the GUI correctly
  displayed `cool · SQLite cache (Player: default)`. Without a unique match,
  player-supplied data remains authoritative.
- **Bank-led lighting moods:** The bank now owns the base palette, mood controls
  speed and phrases shape staging within that color family. For
  `mid · chorus · cool`, the chorus stays blue/violet while using all eight spots
  and group exchanges. Calm passages receive softer accents. Waveform energy
  refines brightness and saturation; hue shifts remain bounded to ±8 degrees.
  Style changes latch on beat 1 and fade smoothly. This behavior has been
  confirmed in the local live setup.
- **Hardware path exercised:** RGBW 16-bit output through a Showtec NET-2 and
  Ape Labs Connect works in the local setup. Screen colors are an approximation;
  successful UDP transmission alone does not confirm receipt by the device.
- **Shared processing verified:** Live, replay, preview and output use the same
  lighting logic. Latest local checks: **111 passing Node/TypeScript tests**,
  successful Java regression, type checking and build. These are local results,
  not a claim about remote CI or other hardware models.

**Limitations:** XDJ-XZ testing does not validate other hardware models.
Master-level knob position, audio meters and Beat FX settings are currently
unavailable on the XDJ-XZ. On-air represents reported channel state, not a
measurement of audio level.

Output via the [RB-DMX1](../../../../docs/rb-dmx1/README.md) is on hold. Connections
shows USB status and the latest HID request. The automatic check is read-only. `npm run rb-dmx1:check` remains a
separate in-memory DMX test.

#### XDJ-XZ status diagnostics

XDJ-XZ logs show the physical USB 1 and USB 2 ports while retaining
`SD_SLOT` and `USB_SLOT` internally. Both decks share one virtual player startup promise per
connection and can query their tracks as soon as it resolves.
Deck cards and logs prefer live status BPM including pitch, then beat BPM and
finally track BPM. On a track change an unchanged BPM needs confirmation.
After 1.5 seconds of inconclusive status the lookup proceeds without a BPM hint.

Vite reports track IDs, media slots, artists, titles and changes to playback,
tempo and master from the session state. The receiver logs SQLite hits, live
queries and timings. Matching tracks share one request. A validated entry in
`data/prodj-tracks.sqlite` skips the export database transfer for that track.
Failures and 20-second timeouts allow up to two retries while status continues.

Player 5 starts directly in keep-alive mode with `fullStartup: false` by default. Use `PRODJ_LINK_PLAYER=3 npm run dev` for comparison.
When Node masks the local MAC on macOS, the receiver reads the selected
Ethernet adapter once with `ifconfig` at connection time. An explicit
`PRODJ_LINK_MAC` value (`interface=MAC`) takes precedence. The receiver
logs the address source and warns after 15 seconds without deck status.
Vite lists Pro DJ Link and Art-Net devices by name, MAC (if known), IP and
device IDs or ports. Player 1 announces the XDJ-XZ MAC.
Deck 2 and mixer 33 advertise logical addresses.

#### Waveform reception

The TypeScript receiver reads the detailed waveform from rekordbox analysis.
It publishes one v2 `waveformData` event per loaded track with the track
identity, `sampleMs: 50` and heights from 0 to 31. Waveform and position use
the same `{id, player, slot}` track identity.

Shared live/replay processing derives position-dependent brightness with an
80 ms attack, 350 ms release, fixed waveform-scale normalization and a peak
accent capped at 15 percentage points. The factor ranges from 20 to 100 percent
and multiplies the existing spot intensity. Missing, foreign or unsupported
waveforms and unknown positions preserve the previous lighting behavior. Track
changes, unloads and disconnects clear the corresponding data. Seeking samples
the same precomputed envelope; tempo changes affect position extrapolation.
Three-band waveforms are not yet supported for brightness modulation. These
values describe track dynamics, not mixer output levels. This addition does
not start or enable hardware output.

#### OSC recording and comparison

The recorder writes redacted OSC data to
`.local/djay-osc.ndjson`. The private `.local/djay-osc-analysis.sqlite` holds
plain-text track metadata and playback intervals per deck. Keep both local.
After a restart, the recorder can recognize ongoing playback from advancing
positions and consecutive beats. It marks the observed start and leaves
unknown track details empty.
For new recordings, `v_track_metadata` supplements missing artist and album
fields from the local library and reports the source of each field. Live
diagnostics and `npm run osc:compare -- --matches` label verified unique
matches as `supplemented`. The original key, duration and original tempo
must agree with the same entry. When original tempos differ, a unique
candidate can earn `grid-verified` after at least 32 consecutive beat pairs.
This per-deck approval expires on interruptions or insufficient agreement.
For all three grades,
lighting uses the three PWV7 frequency bands and their relative energy at the
current OSC position. Missing data or position leaves frequency gain neutral.
The server compares live OSC beats with the library grid per
deck. See `djayInput.decks[].beatgrid` at `/api/lighting-output` for the
drift-corrected position and, with stable 1:1 alignment, the beat offset
within a bar. Lighting still uses djay timing and section cues.
During SQLite locks the recorder buffers up to 8,192 deck updates and retries
automatically.
See [OSC recordings](../../../../src/infrastructure/recordings/README.md#djay-pro-osc).
Run `npm run osc:compare` to compare completed playback intervals with local
beatgrids and phrases offline. The report compares fixed and rolling drift
correction on the same beat pairs. It scores phrase categories and proposed
lighting roles separately. For unresolved playbacks it also checks whether
a unique candidate matches the beatgrid after BPM normalization. This check
leaves track assignments and lighting unchanged. Use `npm run --silent osc:compare -- --json`
for the private detailed report.
Use `npm run osc:compare -- --matches` to review all observed tracks,
including provisional matches and conflicting versions.
Use `npm run osc:compare -- --transitions` to inspect overlaps and crossfades
between the two Automix decks.

#### Development operation

The bridge is restricted to the local computer on port **8787**. The browser
connects through `/events`, which the development server proxies to the bridge
over WebSocket. A static web build alone cannot provide live data: deployment
also requires the running bridge and a corresponding WebSocket proxy.

Receiver changes require restarting `npm run dev`; web UI changes use HMR during
development. Multiple network adapters on the same subnet can affect adapter
selection and reception. The bridge logs its selected address and player number.

#### Development and verification

```bash
npm test
npm run check
npm run fixture:replay
npm run build
```

Tests cover event validation, state transitions, shared live/replay handling and
the TypeScript receiver. Anonymized hardware recordings and their provenance are documented
in [recordings](../../../../src/infrastructure/recordings/README.md). Diagnostics describe
observed reception since connection/device return, not guaranteed freshness.
Passing fixtures do not replace hardware verification.
See [AGENTS.md](../../../../AGENTS.md) and
[.github/copilot-instructions.md](../../../../.github/copilot-instructions.md) for project rules.

### Architektur / Architecture

```text
ProDJ Link → TypeScript / alphatheta-connect → WebSocket events v2
                                                      ↓
Fixture replay → shared parser and session → Astro / Preact UI
```

| Bereich / Area | Aufgabe / Responsibility |
| --- | --- |
| `scripts/prodj-link-receiver.ts` | TypeScript-Empfänger und WebSocket-Ereignisse / TypeScript receiver and WebSocket events |
| `src/domain/` | Eventvertrag und Fachmodelle / Event contract and domain models |
| `src/application/` | Gemeinsame Session und Zustandswechsel / Shared session and state transitions |
| `src/infrastructure/` | Live-Transport und Replay / Live transport and replay |
| `src/components/`, `src/styles/` | Oberfläche / User interface |
| `scripts/` | Entwicklungs-, Build- und Testbefehle / Development, build and test commands |

Astro rendert die Seiten, Preact die interaktiven Live-Ansichten. Bei Bedarf
nutzen wir gemeinsame Komponenten aus `@hfanieng/ui` im Heiko-Repository.
Starlight ist für einen späteren eigenen Dokumentationsbereich vorgesehen.

Astro renders the pages and Preact powers the interactive live views. We reuse
`@hfanieng/ui` components from the Heiko repository where useful. We plan to
use Starlight when we add a dedicated documentation section.
