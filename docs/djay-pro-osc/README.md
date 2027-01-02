# djay Pro OSC

## Einrichtung und Versand

In **djay Pro → Einstellungen → Erweitert** OSC aktivieren. Für den lokalen
Empfänger in ProDJ Beats `127.0.0.1:10000` auf demselben Mac oder die LAN-Adresse
aus **Connections** mit UDP-Port 10000 eintragen. djay sendet über UDP und
empfängt keine OSC-Befehle. Die Schnittstelle gilt für Mac und Windows. Der
Empfänger filtert die Nachrichten. Positions- und Pegeldaten laufen laut
Hersteller mit 60 Hz. Andere Werte kommen bei Änderungen. Die Statuszeile zeigt
Ziel und Nachrichtenrate. Bei aktivierter Einstellung startet OSC beim nächsten
Öffnen von djay automatisch wieder.
[Algoriddim-Handbuch](https://help.algoriddim.com/user-manual/djay-pro-mac/settings/osc)

## Adressen

`N` steht für Deck `1–4`. Die Suffixe werden an den jeweiligen Präfix angehängt.
Schalter verwenden `0` und `1`.
[Algoriddim-Handbuch](https://help.algoriddim.com/user-manual/djay-pro-mac/settings/osc)

| Präfix | Suffix | Wert |
| --- | --- | --- |
| `/djay/mixer/` | `crossfader` | `0` links, `0.5` mittig, `1` rechts |
| `/djay/mixer/turntableN/` | `lineFader`, `externalLineFader` | `0–1`. Extern nur bei per USB-MIDI gemeldeter Faderposition. |
| ↳ | `eq/low`, `eq/mid`, `eq/high`, `filter/position` | Reglerstellung `−1…1` |
| ↳ | `filter/type` | Gewählter Filtereffekt |
| ↳ | `meter` | dB mit Headroom, vor Fader und Ausgangslimiter. `−300` bis etwa `+24`, Rot ab `0`. |
| `/djay/turntableN/song/` | `loaded`, `duration` | Ladezustand, Dauer in Sekunden |
| ↳ | `title`, `artist`, `album`, `genre` | ASCII-Text mit Escape-Sequenzen wie `\123` |
| ↳ | `key`, `bpm` | Tracktonart, Basis-BPM aus der Bibliothek |
| `/djay/turntableN/playback/` | `playing`, `bpm`, `key` | Wiedergabestatus, aktuelles Tempo und aktuelle Tonart |
| ↳ | `time`, `bar`, `beat` | Sekunden, Taktnummer ab `1`, Beat `1–4` |
| ↳ | `phase`, `barPhase` | Beatphase `0–1`, Taktphase `0–4` |
| ↳ | `segment/type`, `segment/upcomingType` | Aktueller und nächster Songabschnitt |
| `/djay/turntableN/loop/` | `active`, `beats`, `inTime`, `outTime` | Loopstatus, aktuelle oder vorgewählte Beatanzahl, Grenzen in Sekunden |
| `/djay/turntableN/fx/E/` | `type`, `active`, `dryWet` | Effektname, Status, Mischanteil `0–1` |
| ↳ | `parameterIsStepped`, `parameterSteppedValue`, `parameterContinuousValue` | Modus (`1` in Beats), Beatanzahl, stufenloser Wert `0–1` |
| `/djay/turntableN/neuralmix/S/` | `audibleVolume`, `level`, `mute`, `solo` | Effektiver Stem-Pegel `0–2`, Reglerstellung `0–1`, Mute und Solo |
| `/djay/turntableN/neuralmix/` | `eq/low`, `eq/mid`, `eq/high` | EQ-Regler `0–2` |

FX-Slot `E` ist `1–3`. Stem `S` ist `drums`, `bass`, `harmonic` oder `vocals`.
`audibleVolume` berücksichtigt unter anderem Stem-Regler, Mute, Solo, EQ und
Crossfader. Mute und Solo haben eigene Meldungen. `song/key` und `playback/key`
verwenden dieselbe Kodierung.
Die ersten Werte sind `0` C-Dur, `1` a-Moll, `2` Des-Dur, `3` b-Moll, `4` D-Dur.
[Algoriddim-Handbuch](https://help.algoriddim.com/user-manual/djay-pro-mac/settings/osc)

## Abschnittsfarben

Bei `section`-Ereignissen färbt die OSC-Vorschau den Abschnittsnamen in der
Spalte **Wert**. In der Deck-Karte steht der aktuelle Abschnitt auf einem
dunkel getönten Balken derselben Farbe. Der Lighting-Vergleich verwendet
ebenfalls diese Palette. Sie deckt
alle 13 im djay-Pro-Handbuch aufgeführten Typen und die Markierung `Trim` für
Stille am Trackanfang oder -ende ab. Unbekannte OSC-Namen bleiben lesbar und
erhalten die normale Textfarbe.
[Abschnittstypen im Algoriddim-Handbuch](https://help.algoriddim.com/user-manual/djay-pro-mac/mixing/song-sections/sections-on-the-waveform)

![Abschnittsfarben für Intro, Verse, Pre-Chorus, Chorus, Post-Chorus, Bridge, Buildup, Drop, Break, Breakdown, Groove, Instrumental, Outro und Trim](section-colors.svg)

Die Farben für Pre-Chorus, Chorus und Post-Chorus stammen aus der djay-Pro-Ansicht.
OSC überträgt die Abschnittsnamen. Individuelle Farbänderungen unter
**Settings → Appearance → Sections** werden daher in ProDJ Beats nicht
automatisch übernommen.
[OSC-Referenz von Algoriddim](https://help.algoriddim.com/user-manual/djay-pro-mac/settings/osc)

## Auswertung in ProDJ Beats

- **Trackdaten:** Der OSC-Empfänger dekodiert Unicode-Escapes wie `\u2019` in
  Titel, Interpret und Album. Live-Ansichten, Bibliotheksabgleich und neue
  Einträge der Wiedergabehistorie erhalten dieselben dekodierten Werte.
- **LRCLIB-ID:** Beim Laden übernimmt ProDJ Beats die vorhandene ID eines
  eindeutigen Library-Treffers. Fehlt der Link, startet eine Metadatensuche
  mit Titel, Interpret und Album. Die exakte Library-Laufzeit hat Vorrang.
  Gibt es keinen exakten Treffer, darf die Dauer um bis zu eine Sekunde
  abweichen. Eine ID wird nur bei genau einem Treffer in der jeweiligen
  Stufe gespeichert. Unterschiede in Großschreibung und Album-Trennzeichen
  sind zulässig.
  Das Vite-Log zeigt die ID oder den offenen Status. Abruf und Import der Lyrics
  erfolgen im Lyrics-Modul.
  [LRCLIB-Metadatensuche](https://lrclib.net/docs)
- **Timing:** `playback/beat` entspricht `beatWithinBar`. Die Eins markiert den
  Taktbeginn. `trackBeat` steht im Projektvertrag für die absolute Beatnummer im
  Track und bleibt für diese Quelle offen.
  Beim Rücksprung an den Start kann djay für Takt und Beat vorübergehend null
  melden. Solange das Deck Positionsdaten sendet, bleibt der geladene Track
  verfügbar und Lyrics folgen der neuen Position.
- **Abschnitte:** Mit `upcomingType` lässt sich ein Licht-Cue vorbereiten. Die
  Adresse liefert einen Abschnittstyp. Für die Cue-Anzeige vergleicht der
  Recorder `type` mit dem empfangenen Beat 1. Der gemessene Vorlauf variiert.
- **Mix:** `meter` beschreibt den Pegel vor dem Kanal-Fader. `lineFader`,
  `externalLineFader` und `crossfader` geben zusätzlichen Mixkontext. Die Referenz
  führt keinen `OnAir`-Status und kein Tempo-Master-Signal auf.
- **Messrate:** Im lokalen 12-Sekunden-Mitschnitt kamen rund 49 OSC-Bundles pro
  Sekunde an. Die dokumentierten 60 Hz und die gemessene Empfangsrate sind
  unterschiedliche Angaben. Die Ursache der Abweichung ist offen.

Details zu Messaufbau, Abschnittswechseln und lokalem Recorder stehen bei den
[OSC-Aufzeichnungen](../../src/infrastructure/recordings/README.md#djay-pro-osc).

## Harmonic Lighting mit djay OSC

Die [gemeinsame musikalische Datenbasis](../../src/content/docs/developer/README.md#lighting-music)
hält die Angaben beider Decks getrennt. OSC liefert den Beat im Takt,
aber keine absolute Beatnummer im Track. Die Ankündigung der nächsten
Phrase bleibt vom bestätigten Wechsel getrennt. Offline-Zuordnungen und
Driftmessungen fließen nicht in die laufende Lichtausgabe ein.

Im OSC-Pilot übernimmt `segment/type` bereits die Rolle des aktuellen
Abschnitts. Der Adapter reicht den aktuellen und nächsten Abschnitt pro Deck
weiter. Die gemeinsame Lichtlogik wählt auf Beat 1 Profil, Muster und Palette.
Auf Beat 1 steuert der bestätigte aktuelle Abschnitt auch die Traversen.
Die Front Truss führt standardmäßig. Im Break, Pre-Chorus und Build-up führt
die Backtruss, und im Chorus und Drop spielen beide Traversen. Die Helligkeit
beider Traversen wechselt über einen Beat. `upcomingType` allein löst keinen
Wechsel aus.
Der gedimmte Fächer beginnt im Intro außen, im Outro innen. Im Chorus
wechseln sich die inneren und äußeren Paare der Backtruss bei den
Gruppenschritten ab. Groove und Instrumental verwenden Gruppen. Im Buildup
und Pre-Chorus öffnet sich die Front in vier Schritten und wird über acht
Schritte heller. Ab dem fünften Schritt läuft hinten ein zweiter Spot
spiegelbildlich mit. Der Drop nutzt alle zwölf Spots. Trim und
unbekannte Namen verwenden das Standardprofil. Stem-Akzente bleiben eine mögliche Erweiterung.
[OSC-Adapter](../../src/infrastructure/djay-osc-source.ts) · [Lichtlogik](../../src/domain/lighting.ts)

| Funktion im bisherigen Aufbau | Umsetzung mit djay OSC |
| --- | --- |
| **Phrase** steuert das Lichtmuster | `segment/type` bestimmt die Szene. Intro/Outro bleiben ruhig, Verse/Groove nutzen Gruppen, Break die flächige Szene. Buildup bekommt ein ansteigendes Muster, Drop einen einzelnen Akzent beim bestätigten Eintritt. `Instrumental` kann zunächst das Gruppenmuster nutzen. Für `Trim` und unbekannte Namen bleibt das Standardprofil. |
| **Mood** bestimmt das Grundprofil | Ein manuell gewähltes Grundprofil hält den Charakter der Show konstant. Der Abschnitt bestimmt die Bewegung. Der geglättete Live-Pegel moduliert die Helligkeit. Ein lauter Track ist für sich genommen kein Mood-Signal. |
| **Bank** bestimmt die Farbfamilie | Eine Bank mit eigener Palette hat Vorrang. Sonst bestimmt die Camelot-Tonart die Farbfamilie und der Abschnitt die Akzente. Ohne bekannte Tonart bleibt die Phrasenpalette erhalten. |

Für den **Beat-1-Cue** kündigt `upcomingType` die nächste Szene an. Das
Signal enthält keinen Startzeitpunkt. Die Engine bereitet beim Führungsbeat
die Dauer der Farbüberblendung vor. Erst wenn die gemeldete Phrase zur
Ankündigung passt und ihr Wechsel innerhalb von ±40 ms um Beat 1 bestätigt
wird, gilt die vorbereitete Dauer. Chorus und Drop erhalten einen Beat,
Buildup und Pre-Chorus anderthalb, Break und Outro drei. Sonst bleiben es
zwei Beats. Eine geänderte oder leere Ankündigung ersetzt die bisherige
Vorbereitung. Die Helligkeit wird anhand der Ankündigung allein nie abgesenkt.

Einen einmaligen Übergangsakzent löst erst
ein Wechsel von `type` innerhalb des vorhandenen ±40-ms-Fensters um Beat 1 aus.
Der Akzent klingt über einen halben Beat ab. Im Break, Buildup und
Pre-Chorus bleibt der Vollflächenakzent aus, damit der ruhige Verlauf
oder der Aufbau erhalten bleibt. Das Fenster bezieht sich auf
empfangene OSC-Zeitpunkte. Bei einer Bestätigung
außerhalb des Fensters kann die reguläre Szene am nächsten Taktbeginn folgen.
Pause, Seek, Trackwechsel und Signalverlust verwerfen eine vorbereitete Szene.
Zwei direkt aufeinanderfolgende Abschnitte mit gleichem Label lassen sich ohne
weitere Grenzinformation anhand der OSC-Referenz nicht zuverlässig unterscheiden.
[Abschnittsmessung](../../src/infrastructure/recordings/README.md#section-changes)

| OSC-Signal | Einsatz für Harmonic Lighting |
| --- | --- |
| `playback/key`, `song/key` | Die Wiedergabetonart berücksichtigt Transposition und hat Vorrang vor der Tracktonart. Gültig sind ganzzahlige Codes von 0 bis 23. Das Führungsdeck übernimmt Farbwechsel auf der Eins. Beim Crossfade wird die Tonart des Partners beim Einstieg und danach auf der Eins des Führungsdecks übernommen. |
| `meter`, `lineFader`, `externalLineFader`, `crossfader` | Den Peak des letzten Beats glätten und begrenzt auf die Helligkeit anwenden. Bei automatischen Übergängen gewichten die internen Kanal-Fader die Lichtanteile beider Decks. Externe Fader bleiben unberücksichtigt. Der Meter liegt vor Fader und Limiter. Die Faderpositionen ergeben daher allein weder den Ausgangspegel noch einen Wechsel des Führungsdecks. |
| Neural Mix `audibleVolume` | Drums steuern die Stärke des Beatpulses, Bass die Akzente auf Beat 1, Harmonic den Farbanteil und Vocals einen dezenten Weißanteil. `audibleVolume` bildet laut Referenz die wirksame Stem-Einstellung ab. Es ist kein separat gemessener Audiopegel jedes Stems. Fehlende Werte lassen die Szene unverändert. |
| `filter`, EQ, Loop, FX | Als spätere Akzente geeignet, etwa ein engeres Laufmuster während eines aktiven Loops. Effektstatus und Reglerwerte liefern Kontext für DJ-Eingriffe. |

Im redigierten Mitschnitt vom **2. Dezember 2026, 21:33–21:39 Uhr MEZ**, waren
`Drop`, `Groove`, `Instrumental`, `Trim`, Kanalpegel, Crossfader und
`audibleVolume` aller vier Stems enthalten. `song/key` und `playback/key` trugen
in diesem Ausschnitt ausschließlich den Wert `1` (a-Moll). Buildup, ein
Tonartwechsel und die Kanal-Fader wurden in diesem Ausschnitt nicht beobachtet.
Algoriddim beschreibt Buildups und Fluid Key für TrackSense. Die OSC-Referenz
führt keine vollständige Abschnitts-Timeline, Phrase-Sync-Ausrichtung,
Phrase-Meter-Daten oder True Loudness als eigene OSC-Signale auf.
[OSC-Referenz von Algoriddim](https://help.algoriddim.com/user-manual/djay-pro-mac/settings/osc) · [TrackSense](https://www.algoriddim.com/tracksense) · [Beat-Link-Metadaten](https://github.com/Deep-Symmetry/beat-link#getting-track-metadata)

Vorschau und Art-Net verwenden denselben Abschnitt, Cue und Beat-Peak. Der Peak
des gerade abgeschlossenen Beats wird zwischen −48 und −6 dB auf 20 bis 100 %
Helligkeit abgebildet und mit dem vorherigen Helligkeitswert gemittelt. Ohne
Peak greift die bisherige Helligkeit. Ein Sample im selben Paket wie ein
Beatwechsel zählt bereits zum neuen Beat. Für den Tonartmodus einen hörbaren
Tonartwechsel oder einer Transposition prüfen. Stem-Akzente lassen sich separat
mit Mute und Solo prüfen. Das vollständige redigierte NDJSON bleibt die
Messgrundlage. Fehlende OSC-Werte bleiben im Eventvertrag optional.

## OSC-Pilot in ProDJ Beats

In Connections djay Pro OSC über die Checkbox **Decks**, **Lighting** oder
beide zuweisen. Connections zeigt die IPs der Absender mit kürzlich empfangenen
OSC-Paketen. Der erste djay-Pro-Absender wird gewählt. Liefert er keine
aktuellen Deck-Transportdaten mehr, kann ein anderer djay-Pro-Absender mit
Deckdaten automatisch übernehmen. Senden beide weiter Deckdaten, bleibt der
gewählte Absender aktiv und lässt sich im Dropdown wechseln. Die Nullwerte
ungeladener Decks zählen dabei nicht als Deckdaten. Andere OSC-Geräte
erscheinen in der Liste, sobald sie an ProDJ Beats senden. Die automatische
Taktwahl übernimmt ein Deck, wenn es als einziges aktuelle Beats liefert.
Kommen weitere Decks hinzu, bleibt die Taktquelle bei frischen Beats
grundsätzlich aktiv. Eine Ausnahme ist die musikalische Übergabe zwischen
Deck 1 und 2. Bei Pause oder Signalausfall kann das einzige verbleibende
Deck mit aktuellen Beats mit seinem nächsten Beat übernehmen. Bei mehreren
gleichzeitig verfügbaren Decks ohne bisherige Taktquelle wartet Lighting.

In Connections kann ein erkanntes Deck die Automatik übersteuern. Der Eintrag
**Automatische Taktwahl** hebt die manuelle Wahl wieder auf. Die Vorschauquelle
gilt im jeweiligen Browser-Tab. Die Taktwahl gilt für den gemeinsamen
OSC-Empfänger bis zum Neustart.

**Wiederanlauf bei bereits geladenem Track**

Startet der ProDJ-Beats-Empfänger, während in djay Pro bereits ein Track
geladen ist, kann OSC schon die laufende Position liefern, während Titel,
Interpret, Album und Dauer fehlen. Dadurch können Cover und Lyrics in Artwork
auf eine Trackzuordnung warten. djay Pro sendet Track-Metadaten bei Änderungen.
Der aktuelle Deckzustand lässt sich über OSC nicht anfordern.

Beim Laden kann der Empfänger Titel und Interpret bereits vor der Wiedergabe
erhalten. `song/loaded` meldet den Ladezustand mit `1` oder `0`; die Metadaten
kommen über eigene Adressen. Auf **OSC** zeigt die Deck-Karte den aktuellen
gemeldeten Abschnitt unabhängig davon, wie lange die Zeile zum Wechsel in der
rollierenden Vorschau sichtbar bleibt.

Im Livebetrieb hat ein erneuter Start der OSC-Ausgabe von djay Pro die
Anzeige aktualisiert. Ist der Empfänger bereits bereit, lässt sich die
Ausgabe in djay Pro unter **Settings → Advanced → Enable OSC** aus- und
wieder einschalten. Eine automatische Wiederherstellung der Trackzuordnung
nach einem Empfänger-Neustart bleibt offen.

[Algoriddim OSC-Referenz](https://help.algoriddim.com/user-manual/djay-pro-mac/settings/osc) ·
[DMXDesktop zum erneuten Senden der Deckdaten](https://www.dmxdesktop.com/intelligent-lighting/djay-pro#if-it-does-not-connect)

**Musikalischer Crossfade in der Automatik**

Die Zuordnung setzt Deck 1 links und Deck 2 rechts voraus. Die Prozentwerte
gelten in Bewegungsrichtung zum eingehenden Deck. Beide Decks müssen spielen
und aktuelle Beats liefern. Die Automatik braucht eine bestehende Taktquelle
und einen beobachteten Faderwert im ersten Viertel. Ein Einstieg in der Mitte
reicht nicht aus. Weitere aktive Beatquellen auf Deck 3 oder 4 sperren die
Überblendung.

- Ab 10 % bereitet die Engine die Partnerfarben vor. Bei bekannten aktuellen
  Phrasen beginnt ab 25 % die Überblendung der Farben und Traversenanteile.
  Bei 90 % ist sie abgeschlossen. Die Faderposition wird pro Führungsbeat
  übernommen. Ein Fadertelegramm allein löst keinen Lichtimpuls aus.
- Ab 50 % übernimmt das eingehende Deck auf seiner nächsten gemeldeten Eins.
  Nur das Führungsdeck liefert den Puls und die einmaligen Akzente.
  Beim Zurückziehen bis auf 40 % oder weniger kann das ursprüngliche Deck
  auf seiner Eins zurückübernehmen. Das verhindert Pendeln um die Mitte.
- Die manuelle Deckwahl hat Vorrang. Bei einem Sprung, Trackwechsel,
  einer Pause oder fehlenden aktuellen Daten verfällt der Übergang.
  Die normale Taktwahl bleibt verfügbar. Die Prozentwerte beschreiben
  eine Lichtgestaltung und erlauben keine Aussage über den Ausgangspegel.

**Kanal-Fader im Automix**

Während eines erkannten Crossfades senkt `lineFader` den Lichtanteil des
jeweiligen Decks proportional zur gemeldeten Stellung. Die Engine übernimmt
Werte von 0 bis 1 auf dem Führungsbeat. Beim Einstieg berücksichtigt sie
Meldungen der letzten 1,5 Sekunden. Danach gilt die letzte gültige Stellung
pro Kanal bis zur nächsten Änderung oder zum Ende des Übergangs. Ohne
gültigen Wert bleibt der jeweilige Beitrag ungedämpft.

Bei gleichen Crossfade-Anteilen und Kanalstellungen von 25 % und 75 % ergibt
sich eine Gesamthelligkeit von 50 % der ungedämpften Mischung. Das zweite
Deck bestimmt dann 75 % der Farbüberblendung. Sind beide Fader geschlossen,
bleibt die automatische Szene während des Übergangs dunkel. Bei unbekannter
Phrase wirkt nur die Dämpfung. Bei bekannten Phrasen folgen auch Farben,
Traversen und Frequenzen der Gewichtung.

Die Taktübergabe richtet sich weiterhin nach Crossfader und Beat. Einzelne
Kanalbewegungen starten keinen Übergang. Manuelle Deckwahl, Pro DJ Link
und die manuelle DMX-Steuerung bleiben unverändert.

**Frequenzen und Energie**

Die Frequenzwerte stammen aus der PWV7-Analyse in der lokalen Bibliothek.
Der Adapter verlangt direkt empfangene Angaben zu Titel, Künstler und Album
mit exakter Übereinstimmung. Die Dauer darf höchstens eine Sekunde, das
Originaltempo höchstens 0,1 BPM abweichen. Eine weitere Version desselben
Titels und Künstlers mit unbekannter Dauer oder innerhalb von zwei Sekunden
sperrt die Zuordnung. Wiederhergestellte Metadaten allein reichen nicht aus.

Jede Position kann bis zu 1,5 Sekunden Banddaten enthalten. Bei einem Sprung
ersetzt die neue Position den Ausschnitt. Die Engine überblendet die Beiträge
mit derselben Gewichtung wie die Traversen. Fehlende Daten lassen den Beitrag
des jeweiligen Decks unverändert. Der live gemeldete Peak des letzten Beats
bleibt für die Pegelsteuerung erhalten.

Entwickler können die serverseitige Art-Net-Automatikquelle und den
Startwert des Führungsdecks in `.env.local` vorgeben. Die folgenden Werte
sind ein optionales Profil für den OSC-Pilotbetrieb.
`PUBLIC_PRODJ_DJAY_LEAD_DECK` kann zusätzlich ein Deck von 1 bis 4 festlegen.

```dotenv
PUBLIC_PRODJ_LIVE_SOURCE=djay-osc
PRODJ_DJAY_OSC_MIRROR=true
```

Im VS-Code-Terminal von `prodj-beats` mit `Ctrl+C` beenden, falls der
Entwicklungsserver läuft, und danach starten.

```sh
npm run dev
```

- **djay:** OSC an `127.0.0.1:10000` oder die passende LAN-Adresse aus **Connections** senden.
  Decks bleiben sichtbar, wenn sie einen Track melden. Die Deck-Ansicht
  markiert die aktuelle Taktquelle als **Lighting Lead**.
- **Deck-Karten:** Basis- und Live-BPM erscheinen getrennt. Die Restzeit
  ergibt sich aus Position und Dauer. `Current key` zeigt die von djay
  gemeldete Wiedergabetonart in numerischer Notation (zum Beispiel `8A`).
  Album erscheint, sobald djay einen Wert liefert. Die OSC-Ansicht zeigt
  `Section` und `Next Section`. `Phrase` ist in der Pro-DJ-Link-Ansicht verfügbar.
  Die Karten markieren das Führungsdeck und zeigen aktuelle und nächste
  Abschnitte, Takt, Beat, Track-Fortschritt und den Live-Pegel vor dem Fader.
  Das Jogwheel zeigt die gemeldete Abspielposition mit Zeit und Fortschrittsring.
  Darunter markiert die Songstruktur-Leiste die Abspielposition und färbt die
  bereits beobachteten Abschnittsbereiche. Bereiche vor dem Empfang und über
  einen Seek hinweg bleiben offen. djay liefert keine separate Phrase-Position
  und keine vollständige Abschnitts-Timeline.
  Die Kanalfader-Stellung erscheint, sobald djay `lineFader` meldet.
  Der Recorder sichert den Track-Cache alle fünf Sekunden bei Änderungen.
  Nach einem Neustart gleicht er die Position mit dem
  lokalen Cache ab. Bei passender Position erscheinen Artist, Titel und
  vorhandene Zusatzwerte wieder. Fehlende Werte bleiben offen, bis djay
  sie sendet. Zusätzlich führt der Recorder unter `.local/djay-osc-analysis.sqlite`
  eine private Trackhistorie mit einzelnen Wiedergabeabschnitten je Deck.
  Die Referenzen auf `library.sqlite` sind vorläufige Kandidaten ohne Einfluss
  auf die Lichtsteuerung. [Cache, Historie und NDJSON](../../src/infrastructure/recordings/README.md#djay-pro-osc)
- **Offline-Vergleich:** `npm run osc:compare` liest abgeschlossene Wiedergaben
  und vergleicht sie je Deck mit der lokalen Bibliothek. Der P95-Wert zeigt
  die absolute Abweichung vor der Korrektur, nach einmaliger Kalibrierung und
  bei fortlaufender Anpassung aus bis zu 16 vorherigen Beatpaaren. Nach einem
  Sprung beginnt die Kalibrierung erneut. Aufnahme und Lichtsteuerung bleiben
  unverändert.
  [Messverfahren und Grenzen](../../src/infrastructure/recordings/README.md#offline-comparison)
- **Gemeinsames Phrasenmodell:** Der Offline-Bericht erhält die Originalnamen
  und trennt musikalische Kategorien von möglichen Lichtrollen. So können
  Chorus und Drop beide einen Höhepunkt markieren. Bei widersprüchlichen
  Angaben führt der erkannte aktuelle djay-Abschnitt. Nur bei strikter
  Trackzuordnung darf rekordbox eine fehlende Angabe im Bericht ergänzen.
  [Rollen und Zeitachse](../../src/infrastructure/recordings/README.md#shared-phrase-model)
- **Trackidentifikation:** `npm run osc:compare -- --matches` bewertet auch
  bereits erfasste Tracks ohne Wiedergabe. Bei abweichendem Album kann der
  Vergleich einen vorläufigen Treffer ausweisen. Mehrdeutige Fassungen
  bleiben offen. Historie und Live-Zuordnung bleiben unverändert.
  [Bewertung und Grenzen](../../src/infrastructure/recordings/README.md#offline-track-identification)
- **Automix:** `npm run osc:compare -- --transitions` untersucht Deck 1 und 2
  offline. Der Bericht trennt parallele Wiedergabe, Faderbewegung und Pausen.
  Die Mitte bezeichnet die Reglerstellung 50 %. Sie belegt weder gleiche
  Lautstärke noch einen Wechsel des Führungsdecks.
  [Messpunkte und Auswertungsgrenzen](../../src/infrastructure/recordings/README.md#automix-transitions)
- **Track-Abdeckung in Library Lighting:** Ein vollständiger Durchlauf braucht
  eine zugeordnete, abgeschlossene OSC-Aufnahme mit durchgängiger Beat-Passage
  und Positionen bis zum Trackende. Positionsdaten vor dem ersten oder nach
  dem letzten gültigen Beat können Anfang und Ende belegen. Die dargestellte
  Beat-Passage beginnt und endet weiterhin bei den beobachteten Beat-Daten.
- **Protokol:** Art-Net auf UDP `6454`, Universe `0`. Mit dem optionalen
  `PRODJ_DJAY_OSC_MIRROR=true` empfängt Protokol zusätzlich eine unveränderte
  Kopie der vom Recorder dekodierten UDP-Pakete auf OSC-Port `10001` am selben
  Mac. Das lokale NDJSON bleibt redigiert.
- **Lighting:** Nur Beats des Führungsdecks schalten Muster weiter. Auf Beat 1
  greifen das Abschnittsmuster und bei bestätigtem Wechsel im ±40-ms-Fenster
  ein einmaliger Cue. Der vorherige Beat-Peak steuert die Helligkeit. Pause
  hält die Lichtstimmung, und ein Seek
  setzt die Beat-Synchronisierung bis zur nächsten beobachteten Beatgrenze
  zurück. Ausbleibende OSC-Daten führen nach rund 1,5 s zum Blackout.
  Auf `/lighting/` zeigt die Vorschau acht RGBW-Spots an der Front Truss
  und vier 10°-Spots mit eigenen Lichtwerten an der Backtruss. Für B1–B4
  gelten im Art-Net-Patch die DMX-Startadressen 65, 73, 81 und 89.
- **Art-Net-Quelle:** `PUBLIC_PRODJ_LIVE_SOURCE=prodj-link` wählen und neu starten.
  Das ist auch der Standard ohne Einstellung. `?source=replay` bleibt eine
  Wiedergabe im Browser. Der bestehende Art-Net-Sender folgt der serverseitig
  gewählten Live-Quelle.

Absolute Track-Beats und vollständige Trackanalysen bleiben für OSC unbekannt.
Die physische Art-Net-Ausgabe wird separat über die Checkbox **DMX Control**
in Connections aktiviert.
Der Pilot ist eine Entwicklungsfunktion.
