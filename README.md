# ProDJ Beats

*Orchestrating Music, Light & Visuals*

**DJ und Light Jockey (LJ) gestalten den Abend gemeinsam.** ProDJ Beats soll
beide dabei unterstützen, Musik, Lichtstimmungen und Video aufeinander
abzustimmen.

**The DJ and light jockey (LJ) shape the night together.** ProDJ Beats aims
to help them combine music, lighting and video in a live performance.

**[Deutsch](#deutsch) · [English](#english)**

![ProDJ Beats: Live-Anzeige mit zwei Decks und Mixer-Masterdaten / Live display with two decks and mixer master data](docs/images/prodj-beats-live.png)

*Live-Daten eines XDJ-XZ im Browser: zwei Decks und Tempo-Master im Überblick.
Geräteadressen sind für diesen Screenshot ausgeblendet.*

*Live XDJ-XZ data in the browser: two decks and the tempo master at a glance.
Device addresses are hidden in this screenshot.*

## Deutsch

### Ziel und Scope

DJ und LJ sind gleichberechtigte kreative Partner. Gemeinsam entscheiden sie,
wann sie Spannung aufbauen, einen Übergang betonen oder bewusst Ruhe zulassen.
ProDJ Beats soll ihnen dafür eine gemeinsame musikalische Grundlage geben.
Die künstlerischen Entscheidungen bleiben bei beiden.

**Unsere Vision** verbindet vier Bereiche.

- **Automatische Trackanalyse** soll Tempo, Tonart, Dynamik und musikalische
  Phrasen für DJ und LJ nutzbar machen.
- **Harmonic Mixing** soll dem DJ helfen, passende Tracks auszuwählen und
  musikalische Übergänge zu gestalten.
- **Harmonic Lighting** soll dem LJ ermöglichen, Farben, Helligkeit, Bewegung
  und Überblendungen auf die Musik und die gewünschte Stimmung abzustimmen.
- **Video und Visuals** sollen die gemeinsame Dramaturgie aufgreifen. So kann
  ein Bildwechsel einen musikalischen Übergang betonen oder eine ruhige Szene
  über mehrere Phrasen hinweg bestehen bleiben.

ProDJ Beats verarbeitet Live-Daten über Pro DJ Link oder djay Pro OSC.
Das Projekt ist unabhängig von AlphaTheta und Pioneer DJ.

### Aktueller Stand

- **Decks:** XDJ-XZ und djay Pro OSC liefern je nach Quelle Trackdaten, Tempo,
  Beats, Position und Wiedergabestatus.
- **Library, Lyrics und Artwork:** Lokale rekordbox-Daten, zeitmarkierte
  Lyrics und Cover ergänzen die Live-Ansicht.
- **Lighting:** Live- und Replay-Vorschau, Fixture-Katalog, Rig-Entwurf sowie
  Art-Net-Ausgabe für RGBW-Spots und Moving Heads.
- **Prüfstand:** Der XDJ-XZ wurde live geprüft. Die Art-Net-Prüfungen sind in
  [Issue #9](https://github.com/hfanieng/prodj-beats/issues/9) dokumentiert.

### Schnellstart

Im Projektordner mit Node.js ab 22.23.4 und npm ab 9.6.5 ausführen.

```sh
npm ci
npm run dev
```

Öffne [ProDJ Beats](http://localhost:4325/). Weitere Schritte zu Quellen,
Trackvorbereitung und Lichtaufbau stehen im [Benutzerhandbuch](docs/user-manual/README.md#deutsch).

## English

### Goal and scope

The DJ and LJ are equal creative partners. Together they decide when to build
tension, highlight a transition or give the room a quieter moment. ProDJ Beats
aims to give both a shared musical reference while leaving artistic decisions
in their hands.

**Our vision** brings together four areas.

- **Automatic track analysis** should make tempo, key, dynamics and musical
  phrases available to both the DJ and LJ.
- **Harmonic mixing** should help the DJ select compatible tracks and shape
  musical transitions.
- **Harmonic lighting** should let the LJ match colour, intensity, movement
  and fades to the music and the mood they want to create.
- **Video and visuals** should follow the arc of the performance. A visual
  change might accent a transition, or a quiet scene might last several phrases.

ProDJ Beats processes live data from Pro DJ Link or djay Pro OSC.
The project is independent of AlphaTheta and Pioneer DJ.

### Current status

- **Decks:** XDJ-XZ and djay Pro OSC provide track data, tempo, beats,
  position and playback status as available from the source.
- **Library, Lyrics and Artwork:** Local rekordbox data, timed lyrics and
  cover art complement the live display.
- **Lighting:** Live and replay preview, fixture catalog, rig draft and
  Art-Net output for RGBW spots and moving heads.
- **Verification:** The XDJ-XZ has been tested live. See
  [Issue #9](https://github.com/hfanieng/prodj-beats/issues/9) for Art-Net measurements.

### Quick start

Run from the project directory with Node.js 22.23.4 or newer and npm 9.6.5 or newer.

```sh
npm ci
npm run dev
```

Open [ProDJ Beats](http://localhost:4325/). See the [user manual](docs/user-manual/README.md#english)
for input setup, track preparation and lighting operation.

## Dokumentation / Documentation

- [Benutzerhandbuch / User manual](docs/user-manual/README.md)
- [Entwicklung, Architektur und Prüfstände / Developer notes](src/content/docs/developer/README.md)
- [Bibliothek und Lighting-Cache / Library and lighting cache](data/README.md)
- [Pro DJ Link und djay Pro OSC im Vergleich / Input comparison](docs/comparisation/README.md)
- [djay Pro OSC](docs/djay-pro-osc/README.md)
- [Hardware-Aufzeichnungen / Hardware recordings](src/infrastructure/recordings/README.md)

## Besonderer Dank / Special Thanks

Dieses Projekt profitiert von offenen Bibliotheken, öffentlich dokumentierten
Protokollen und dem Austausch in der DJ- und Entwicklergemeinschaft.
Vielen Dank an die Menschen und Projekte, die diese Arbeit ermöglichen und inspirieren.

This project benefits from open libraries, publicly documented protocols and
knowledge shared by the DJ and developer communities. Thank you to the people
and projects that make this work possible and inspire its development.

- [Deep Symmetry / beat-link](https://github.com/Deep-Symmetry/beat-link) –
  Java-Referenz für den Hardwarevergleich / Java reference for hardware comparison.
- [chrisle / alphatheta-connect](https://github.com/chrisle/alphatheta-connect) –
  TypeScript-Empfang für Pro DJ Link / TypeScript reception for Pro DJ Link.
- [DJ Link Ecosystem Analysis](https://djl-analysis.deepsymmetry.org/) –
  öffentliche Protokollanalyse / public protocol research.
- [chrisle / rbxport](https://github.com/chrisle/rbxport) –
  Inspiration und Architekturimpulse / inspiration and architectural ideas.
- [evanpurkhiser / prolink-connect](https://github.com/evanpurkhiser/prolink-connect) –
  offene ProDJ-Link-Implementierung / an open ProDJ Link implementation.

Special thanks to **[brunchboy](https://github.com/brunchboy), evanpurkhiser, Maddix, Morgan Page, nichi, profbx,
Sean Tyas, shiz, syl, trancejesus, xorbxbx, and [AlphaTheta](https://alphatheta.com/)**.

Die Danksagung stellt keine offizielle Beteiligung oder Unterstützung dar.
These acknowledgements do not imply official involvement or endorsement.

## Lizenz / License

[MIT](LICENSE). Abhängigkeiten unterliegen ihren jeweiligen Lizenzen.
Dependencies retain their respective licenses.
