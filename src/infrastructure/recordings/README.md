# Anonymized protocol recordings

## Pro DJ Link

`master-switch.json` is a selected event-v2 recording from a physical XDJ-XZ
session on 2026-10-14. It includes the last device/track reports preceding the
selection, beats, on-air reports and the actual tempo-master changes 1 → 2 → 1.
No event payload is generated to imitate a hardware result.

Before committing, timestamps were shifted to a relative origin, the device
name replaced with `Controller A`, IP addresses replaced with the documentation
address `203.0.113.10`, track IDs consistently remapped, track titles replaced,
and artist/album/year/media fields and cue details removed. Audio and artwork
are not included. Player numbers, musical timing, pitch and handoff values
remain so the original transitions can be reproduced.

The regression tests add clearly synthetic fault scenarios (duplicate/stale
reports, loss/reconnect and late assets). Structured bridge diagnostics are
also synthetic test inputs: this older hardware recording predates that event.
They are not claimed as captured hardware evidence.

## djay Pro OSC

[`djay-osc-segments.json`](djay-osc-segments.json) contains decoded observations
from a 150-second live capture on 2026-12-01, with djay Pro 6.0 on macOS sending
to UDP `127.0.0.1:10000`. The times are relative to the receiver's monotonic
clock. Track metadata, audio and artwork are omitted. The file preserves the
order and timing of selected messages and beat samples. Its format is specific
to the measurement and separate from event-v2 replay.

`npm run dev` starts the OSC recorder with Vite. Point djay's OSC output to
`127.0.0.1:10000`. The VS Code terminal shows one short `[djay OSC]` line per
observed beat change per deck. It shows artist and title before the bar and
beat, then track position, BPM and the latest current and upcoming section when
available. `Peak` is the maximum reported deck meter value during the preceding
beat, in the original OSC scale. `XF` shows the latest crossfader value as a
percentage. `STOP` is logged once per deck on each transition to `playing=0`.
Once djay confirms a track is loaded and supplies both artist and title, the
terminal shows one `GELADEN` line for the deck, even while playback is stopped.
The line includes the OSC album when available. A later OSC album update
appears on its own line. An album from a unique library match is labeled
`(Library)`.
The Vite log reports a track's LRCLIB ID when its metadata matches a unique
Library entry. If the ID is missing, a metadata-only lookup uses the Library
title, artist and album. Exact duration takes priority, with a one-second
tolerance when there is no exact match. A unique hit adds the ID to the
Library link table. Late metadata can update the result without starting
playback. Lyrics retrieval and import belong to the Lyrics module.
Every five seconds and at shutdown the recorder saves changes to the known
artist, title, album when available, latest position, duration, base BPM, live BPM and playback key
for each loaded deck in `.local/djay-osc-tracks.json`. This file is gitignored
and excluded from HTTP serving. After a restart, a position consistent with
the saved sample (at most two minutes old) restores names and available values
in the web deck cards. The terminal marks restored names with `CACHE`. Older
cache files can still restore names. OSC does not report a stable track ID, so
a position match is provisional. Fresh track metadata takes precedence. If no
safe restoration is available, the terminal shows `Trackdaten —` until djay
sends metadata. If djay has
not reported BPM, `≈` marks an estimate from consecutive received beats. A section
change enriches the beat-1 line only when its `type` confirmation arrives within
±40 ms of the downbeat. The line includes the measured OSC timing offset and the
lead time from the matching `upcomingType` when available (`—` if unknown).
The logger holds beat 1 briefly so that confirmations after the downbeat can join
the same line. When a deck stops, seeks or unloads, the pending lead is cleared.
The recorder immediately appends one JSON line per UDP
datagram to `.local/djay-osc.ndjson`, with reception time, elapsed time since
startup and messages in packet order. The file is local and gitignored. Text
values under `/song/` are redacted in the file. `Ctrl+C` stops the recorder
with the dev server. Vite logs a startup error if DigiShow or Protokol already
holds OSC port `10000`. Protokol can receive Art-Net on port `6454` in parallel.

### Private track history

The existing recorder creates `.local/djay-osc-analysis.sqlite` on startup.
Restart the shared dev process after installing the recorder change. No second
listener is required. The database is **unencrypted** and restricted to the
owner (0600). Keep the entire directory private. The NDJSON continues to redact
song strings. Its timestamps and byte offsets connect it to the history.

- `sessions` groups observations by continuous sender. A sender change or a
  recorder restart separates sessions.
- `tracks` records each observed load, the deck, artist, title, album, duration
  in milliseconds, latest valid song/playback BPM and key codes. Missing data
  stays NULL. A cache restoration has `origin='cache'` and no inferred load time.
- `playback` contains separate intervals for play, stop and resume. Decks can
  overlap. Times ending in `_ms` use Unix milliseconds except positions,
  duration and the recorder-relative `first_elapsed_ms`. Byte offsets are
  zero-based in the original append-only NDJSON. The end offset points to the
  closing event or end of the observed range. Preserve the file alongside the DB.
  A recorder close, sender change or partial snapshot (`snapshot-end`) bounds
  observations without asserting a real player stop. A crash can leave open rows.
- `library_track_id` refers only to the local library used at capture time.
  The recorder opens `.local/library.sqlite` or `PRODJ_LIBRARY_PATH` read-only.
  A candidate needs matching artist and title and a duration within one second.
  Album and song BPM (within 0.1 BPM) are checked when present on both sides.
  Incomplete, unavailable, unmatched, conflicting and ambiguous results have
  no ID. Candidate IDs do not trigger lighting or prove timing alignment.

On first open, schema v2 adds `playback.start_origin` without rewriting prior
timestamps or offsets. `started_ms`, `start_byte` and `start_position_ms` describe
the start of the **observed interval**. Only `osc` records an explicit play event.
For `motion` (already moving at startup), `continuation` (playing across a track
replacement) and `legacy` (older rows), the actual play trigger is unknown.

During the first five seconds, a deck without a play/stop signal needs at
least five forward position steps, 400 ms of observations and two consecutive
beat changes. A stationary cue, seek, backwards movement or gap over 250 ms
breaks the evidence. The first sample of the confirmed sequence anchors the
interval. The recorder never extrapolates across a restart. A play event or
confirmed movement can open a track without metadata. Later OSC fields fill in
that deck's row until unload or replacement. A cached identity alone never
starts playback. This recovery only affects private history.

Schema v3 adds `track_supplements` for newly recorded tracks only. Read
`v_track_metadata` for `effective_artist`, `effective_album` and the corresponding
`artist_source` and `album_source` (`osc`, `cache`, `library` or NULL for unknown).
The original `tracks.artist` and `tracks.album` remain separate. Existing rows
are not rematched. The field sources for pre-v3 recordings remain unknown.

Schema v4 adds `track_events` for newly received data. Track metadata stays
in `tracks`. Each event belongs to a track observation and, during playback,
to a single `playback` interval. The recorder writes one row per observed
bar/beat change within a continuous run and suppresses repeated samples of
the same beat. `position_ms` is the track position. A beat has `value='phase'`
when a phase wrap supports interpolation and `value='sample'` otherwise.
`received_ms` is the packet's reception time. Unreported positions stay NULL.

The same table records loads, starts, stops, unloads, replacements, current
section changes, seeks, gaps and the observed position boundaries of each
continuous run. A pause appears as a stop signal followed by a separate start
on resume. Each deck has its own intervals. Adding the table requires a dev
restart and leaves existing recordings intact. Library comparison continues
to use the raw archive until its reader and the existing recordings are
updated in the following work packages.

On the dev server, compact capture starts disabled. Open `/osc/` to start or
stop it and inspect reception, saved beats and coverage per deck. Starting
mid-track or stopping capture before the playback ends creates a bounded
excerpt. The receiver continues to feed Decks and Lighting while compact
capture is off. The legacy history and raw log still run for compatibility.

The recorder requires the full title, duration within one second and original
BPM within 0.1. A supplied artist, album and original key must agree with the
same library entry. Playback tempo and transposed keys do not count.
Versions within two seconds or with unknown duration can veto a suggestion.
Only nonempty fields shared by all nearby versions are used. The view exposes
`supplement_candidates` and a separate `supplement_library_id` only for a
single candidate. Late OSC values take precedence. If a changed song key is
followed by zero BPM, zero duration and unload within 40 ms, a previously
supported suggestion can retain the prior key as `supplement_song_key`.
The raw key remains intact. Suggestions never feed the cache or recorder match
status. Live OSC independently validates direct observations before allowing
`strict` or `supplemented` tracks to supply PWV7 bands and energy. A separate
[beatgrid check](#extended-bpm-candidate-check) can temporarily authorize
`grid-verified` tracks for the same purpose. Stored
suggestions alone cannot enable lighting. Both offline reports reassess the recorded evidence
against the current library. No grade is written back to the history.

The recorder saves metadata changes as they arrive. Keep the NDJSON for
sample-level analysis. If opening or writing the history fails, OSC forwarding
and NDJSON recording continue. The recorder retries automatically after 50 ms,
doubling the delay up to 2 seconds. It keeps up to 8,192 pending deck updates
in memory and replays them in order in transactions of up to 128 updates,
preserving original timestamps and byte offsets. No extra listener is needed.

An overflow discards the backlog and marks the first missing observation as
`history-gap` when writing resumes. A later load or metadata event can start
a new track. On shutdown the recorder makes up to five additional attempts
50 ms apart. Pending data can be lost on persistent failure or process exit.
History diagnostics report the operation, a sanitized error code and retry
delay. Raw error text, paths, sender addresses and track data are excluded.

### Offline comparison

Run from the project root, including while the recorder is running.

```sh
npm run osc:compare
npm run --silent osc:compare -- --json
```

Both commands read a snapshot of playback rows, close the history database,
then read the library and bounded ranges of the original NDJSON. The default
library and override match the recorder. No listener, lighting output or report
file is created. Keep console and JSON output private. JSON includes local IDs,
candidate metadata differences, per-passage results and individual transitions.

- Only stop and unload markers qualify. Open or interrupted rows are listed
  separately. A load without a playback row is outside the report. Rerun after
  a track stops. Strict, supplemented and explicitly provisional matches qualify under
  [offline track identification](#offline-track-identification).
  Key agreement uses song keys, independent of tempo or playback key changes.
- A missing grid or missing observations yield no timing score. An invalid
  grid, inconsistent byte range or unreadable recording yields `invalid-input`
  and a nonzero exit. Preserve the original line endings and byte offsets.
- Track time and phase wrap interpolate beat crossings. Without a usable wrap,
  the first sample on the next beat is used. Gaps over 250 ms, seeks and beat
  discontinuities split passages. The ratio is djay beats per rekordbox beat
  (1:1, 2:1 or 1:2 within 5%). The nearest initial phase fixes the pairing.
  A different phase may be plausible, particularly at half or double tempo.
  Paired downbeats count simultaneous beat-one labels in that pairing.
- Positive offsets mean djay occurs later on the track timeline. A linear fit
  uses the first 60 seconds at most and no more than half the pairs. At least
  four calibration pairs are needed. The report scores the same subsequent
  pairs without correction (`uncorrectedTest`), with the fixed fit
  (`correctedTest`) and with ongoing updates (`rollingTest`).
- Rolling correction predicts the next OSC crossing from its reference grid
  time and the previous 4–16 pairs. A Theil–Sen fit uses the median pairwise
  slope and the median projected offset. Each observation enters the window
  only after scoring. Every passage starts fresh. The offline tempo ratio and
  pairing remain fixed for all three comparisons.
- Rolling statistics include absolute median, P95, maximum, counts within
  ±40 ms and at or beyond half the previous pair interval, plus separate
  statistics for shared downbeats. All outliers remain in the score. The
  final predicted offset and slope describe the last prediction only.
  These errors measure alignment on the track timeline. They cannot establish
  audio output latency, correct track identity or lighting response time.
- Phrase ranges use one-based beats and exclusive ends. Unresolvable ranges
  are counted and omitted. Category agreement weights known overlap by time,
  folding numbered verse variants together. Missing labels have no score.
  Each observed change uses the nearest in-passage rekordbox start independently
  on the original timeline. Distances can reuse a boundary. Positive deltas
  indicate later OSC changes. Lead times use receiver time between a matching
  upcoming label during playback and its announcement as current.

### Shared phrase model

The offline comparison splits each passage at the union of observed section
and library phrase boundaries. JSON `phrases.timeline` retains both sources,
raw labels, normalized kinds and proposed lighting roles. Intervals include
their start and exclude their end. The first interval of a confirmed OSC
change carries its measured lead when available. Transition reports also
describe current and upcoming OSC phrases separately at each measurement.
An announcement alone never replaces the current phrase.

| Normalized kinds | Proposed lighting role |
| --- | --- |
| Intro, outro | Intro and outro remain distinct |
| Verse (including numbered variants), groove, instrumental | Body |
| Pre-chorus, build-up, up | Build |
| Break (including breakdown), down | Release |
| Chorus, drop | Peak |
| Bridge, post-chorus | Bridge and post-chorus remain distinct |
| Trim, unknown, missing | Unscored |

`sameCategoryPct` measures identical normalized kinds. `sameRolePct` also
counts different kinds with a common role. Both weight time with known roles
on both sides. A zero denominator yields null. A role is a hypothesis for
lighting, independent of measured energy or audio identity.

The offline selection keeps a recognized djay section during disagreements.
Only strict matches can fill absent OSC data with a known library role.
Explicit trim and unfamiliar labels stay unassigned. `coverageMs` totals the
selected durations per source and time left unknown. This selection has no
effect on live or replay lighting.

### Offline track identification

```sh
npm run osc:compare -- --matches
npm run --silent osc:compare -- --matches --json
```

This private report covers each observation, including cache restores and tracks
without playback. Repeated observations can share one library ID. It needs only
the two databases. The same assessment runs in the playback comparison.
When rechecking a stored metadata supplement, the full title is compared
without regard to ASCII capitalization. Nearby versions can still veto a match.
Neither mode updates history, authorizes lighting or proves audio identity.

The Library Lighting detail API (`/api/library?detail=lighting&track=<id>`)
returns `oscObservations` for direct OSC observations with a currently verified
`strict` or `supplemented` match, or a `metadata-match` for a Library comparison.
The latter links an incomplete direct recording when the exact title, original
BPM and track duration identify one edition within the usual limits. Known
artist and album still constrain the match. A nearby edition can veto it, while
a key discrepancy remains visible in the two source columns. A `tempo-match`
allows an exact half/double-tempo ratio for one nearby edition when its
original song key also matches. Playback detail checks the original BPM
against the captured OSC packets, and also the original key for a
`tempo-match`. These links do not
authorize live analysis. An observation can include multiple playback
intervals or represent a track load alone. The result contains observation ID,
session ID, deck and grade. It is computed from the two read-only databases.
An empty list indicates no confirmed observations in the available history.
`null` indicates that the history could not be evaluated.

The Library list uses the same associations for its OSC column. A green dot
indicates at least one confirmed observation. The list API sends only the
`hasOsc` status per track, with `null` when the assessment is unavailable.
Explicitly reviewed recordings can be linked in the private history database
via `manual_playback_links`. Each link binds one completed OSC playback and
its observation to an active Library ID and its original rekordbox track ID.
Library Lighting rechecks the recording for complete coverage before displaying
it. Manual links leave captured metadata intact and apply only to Library
comparison. Live identification and lighting eligibility use their own evidence.
The Lighting detail page compares the rekordbox analysis with one confirmed
playback. It prefers the newest complete run and otherwise labels the newest
readable completed playback as a partial or unverified run. A complete run has
one continuous beat-timed range starting within 250 ms of track start, and a
continuous position trace reaching within 250 ms of the end. Position samples
after the last valid beat can confirm playback coverage. They do not extend
the reported beat or section range. `oscPlayback`
identifies that playback, the recording interval and the deck. Original BPM
and key come from OSC song messages in its bounded log range. Beats and section
positions are grouped by continuous observed track ranges. Gaps and seeks do
not extend a range. The detail table shows each OSC section's first observed
track beat, based on the deck's bar and beat messages. rekordbox phrase starts
use the track position of their start beat when the grid can be decoded. A load without a completed playback is
shown as metadata only. This detail view reads the log and databases without
modifying them.

The recorder's original `match` stays visible beside the current `grade`.
Candidates require the exact full title including version qualifiers and,
when supplied, the exact observed artist.
Deltas are djay minus library. Album and song key are compared only when known.
Key disagreement is reported independently. Live BPM and playback key are
excluded. Candidate `eligible` reflects the original metadata limits. Only
`selectedId` identifies the option used for offline comparison.

- `strict` requires the recorded candidate ID and a unique current match under
  the original rules, subject to the additional ambiguity check below.
- `supplemented` requires direct OSC evidence and a single nearby edition.
  The original song key must match. Duration and original tempo must agree
  within 1,000 ms and 0.10 BPM. Any observed album must match. The resulting
  artist and album must both be known. Suggested fields cannot narrow the
  candidate list or count as evidence. Offline, the recorded field origins,
  candidate count, ID and supplemented values must still agree. The recorder's
  validated pre-unload key is used when available. Legacy rows without such
  evidence cannot acquire this grade. A changed association is `stale`.
- `provisional` permits a recorded conflict from direct OSC when albums differ
  and duration and original tempo agree within 1,000 ms and 0.10 BPM. Both
  measurements must be present. Cache conflicts cannot qualify.
- `ambiguous` blocks previously ambiguous matches or multiple versions within
  2,000 ms. Unknown library durations also count as possible versions.
  This wider window only blocks or flags matches.
- `review` covers unresolved conflicts, including near duration misses, and
  candidates lacking sufficient evidence. `incomplete` indicates missing
  identifying metadata. `unmatched` indicates no matching title and artist or
  no close duration. `stale` flags a stored association that no longer holds.
  These grades select no ID. JSON lists alternatives and individual issues.

### Extended BPM candidate check

The default offline playback comparison reports an optional `tempoCheck`
in JSON. The metadata-only `--matches` mode skips this check. A pass sets
`grade` and playback status to `grid-verified` and identifies the candidate in
`selectedId` for this playback only. The original assessment remains in
`metadataGrade`. No library phrases are assigned or approvals stored.
Even unrelated tracks can have similar beatgrids.

Only completed, unassigned direct OSC playbacks with an original conflict
or incomplete metadata qualify. The full title, observed artist if present,
album and original song key must agree. The library must supply an artist.
Duration must agree within 1,000 ms. Another possible edition within 2,000 ms
or with unknown duration blocks the check. For differences above 0.10 BPM,
the comparison multiplies djay tempo by 1, 2 or 0.5 and allows an absolute
difference of up to 0.15 BPM. It verifies song BPM and key in the recording
before stop or unload. Changes during playback invalidate this evidence.

At least one continuous passage must provide 32 aligned beat pairs. Short
passages are never pooled. All evaluated passages must agree on the measured
OSC to library beat stride, independently of the tempo multiplier. At 1:1
the bar offset must also be stable. At 1:2 or 2:1 it remains unknown.
The rolling prediction must have a 95th percentile absolute error of at most
20 ms. A half-beat slip before or after correction rejects the candidate.

Live OSC checks the same metadata directly from the deck. Cached tracks
cannot qualify. Each deck needs its own continuous run of 32 aligned pairs.
The live fit predicts each new pair from up to 16 previous pairs. The P95
limit applies to the most recent 16 predictions and is checked on every
new pair. A higher error suspends approval until the window passes again.
A seek, pause, sample gap over 250 ms, unstable alignment, changed identity
or unload discards previous evidence. The shorter timing calibration alone
cannot enable a candidate. See `djayInput.decks[].beatgrid.verification`
for progress and `matchGrade` for the effective grade. Only PWV7 bands and
relative energy are enabled. Timing and section cues stay with djay.

### Automix transitions

```sh
npm run osc:compare -- --transitions
npm run --silent osc:compare -- --transitions --json
```

This offline mode reads the private history and streams indexed NDJSON sessions
up to a fixed file size. It uses no library match, network or lighting output.
Keep results local. Sessions are independent. Rerun to include later packets.

- A play event on deck 1 or 2 starts an overlap if the other deck is playing.
  When the initial play event is missing, recent forward position movement
  within 100 ms is accepted and flagged. Stop or unload on the outgoing deck
  ends overlap. A 250 ms tail captures late fader updates. Open and interrupted
  transitions are separate. A stop followed by a start on the opposite deck
  without an observed overlap is reported as a gap between events.
- Times use the receiver's monotonic clock in milliseconds. Progress assumes
  deck 1 on the left and deck 2 on the right. Marks are the first observed
  crossings of 10, 25, 50, 75 and 90 percent towards the incoming deck.
  The observed sample span includes any fader tail. The core duration measures
  10–90 percent only for continuous sweeps. These require endpoints within
  5 percent of each side, gaps at most 250 ms, steps at most 10 percentage
  points and at most 2 percentage points of total reverse motion.
- JSON includes track history IDs where known, track positions, beats, phase,
  BPM, section labels, channel meters and line faders when available. Position
  and meter samples expire after 100 ms. Midpoint phase difference is incoming
  minus outgoing wrapped to half a beat for simultaneous samples. Beat deltas
  use four beats per bar. Missing observations stay unknown.
- These are candidate transitions. Manual mixing can produce the same events.
  A fader position and pre-fader meter cannot establish output loudness,
  the audible handover or the tempo master.

### Observed OSC addresses

A separate 12-second capture at rest contained 587 UDP datagrams. Each was an
OSC bundle of 1,088 bytes with timetag `1` (immediately) and 24 `float32`
messages, roughly 49 bundles and 1,174 messages per second. Each deck `N` from
1 through 4 contributed these six messages per bundle:

| Address | Observed value |
| --- | --- |
| `/djay/turntableN/playback/time` | Track position in seconds |
| `/djay/turntableN/playback/beat` | Beat within the bar, `1` through `4` during playback |
| `/djay/turntableN/playback/bar` | Bar number, advanced at the transition from beat `4` to `1` |
| `/djay/turntableN/playback/phase` | Beat progress, `0` to just below `1` |
| `/djay/turntableN/playback/barPhase` | Bar progress in beats, `0` to just below `4` |
| `/djay/mixer/turntableN/meter` | Live channel meter, approximately `−300` to `+0.73` in the samples. The scale reference and measurement point are unverified. |

A 40-second capture with playback, track changes and mixer activity contained
47,593 messages across 79 distinct addresses. It included 289 standalone
messages in addition to the periodic bundles. These address groups were observed:

| OSC address prefix | Observed suffixes |
| --- | --- |
| `/djay/turntableN/playback/` | `playing` (`float32` 0 or 1), `bpm`, `key`, `segment/type`, `segment/upcomingType` |
| `/djay/turntableN/song/` | `loaded` (`float32` 0 or 1), `duration`, `bpm`, `key`, `title`, `artist`, `album`, `genre` |
| `/djay/turntableN/loop/` | `inTime`, `outTime` |
| `/djay/mixer/` | `crossfader` (`float32` 0 to 1), `turntableN/eq/{low,mid,high}`, `turntableN/filter/position` |
| `/djay/turntableN/neuralmix/` | `{drums,bass,harmonic,vocals}/{level,audibleVolume,mute,solo}`, `eq/{low,mid,high}` |

Song text fields carried OSC strings. The segment paths carried either a
string or zero arguments, with the latter observed around a track unload.
The numeric fields in the table used `float32`. An explicit tempo master,
on-air state, stable track ID, absolute track beat and full phrase timeline
were unobserved in these captures.

### Section changes

In the 150-second capture, both segment addresses were observed on deck 1 in
seven pairs. Within each pair, `segment/upcomingType` announced the following
section shortly before `segment/type` confirmed the section that was starting.
To measure lead time, match each upcoming value with the same value in the
**next** pair's `segment/type`. For the six matched transitions, the measured
lead was 8.99–36.09 seconds (4–16 bars). The final `Outro` announcement had no
matching confirmation within the capture window.

All seven section notifications occurred near the change from beat 4 to beat 1.
For the six matched transitions, `segment/type` arrived approximately 4 ms before
to 26 ms after the first beat-1 bundle. These are differences between receiver
timestamps. The measurement did not include audio or lighting output. The
closest observed transition to the intended build-up/drop test was `Pre-Chorus`
to `Chorus` with 18.06 seconds of lead and the downbeat at bar 85. The labels
`Build-up` and `Drop` did not appear in this capture.
