# djay Pro OSC

## Einrichtung und Versand

In **djay Pro → Einstellungen → Erweitert** OSC aktivieren. Für den lokalen
Empfänger in ProDJ Beats `127.0.0.1:10000` eintragen. djay sendet über UDP und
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

## Auswertung in ProDJ Beats

- **Timing:** `playback/beat` entspricht `beatWithinBar`. Die Eins markiert den
  Taktbeginn. `trackBeat` steht im Projektvertrag für die absolute Beatnummer im
  Track und bleibt für diese Quelle offen.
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

## OSC-Pilot in ProDJ Beats

In `.env.local` die Eingangsquelle für Vorschau und Art-Net gemeinsam wählen.
`PUBLIC_PRODJ_DJAY_LEAD_DECK` legt das Führungsdeck fest (`1` bis `4`).

```dotenv
PUBLIC_PRODJ_LIVE_SOURCE=djay-osc
PUBLIC_PRODJ_DJAY_LEAD_DECK=1
PRODJ_DJAY_OSC_MIRROR=true
```

Im VS-Code-Terminal von `prodj-beats` mit `Ctrl+C` beenden, falls der
Entwicklungsserver läuft, und danach starten.

```sh
npm run dev
```

- **djay:** OSC weiterhin an `127.0.0.1:10000` senden. In der Vorschau zeigt
  die Karte **djay Pro OSC** das manuell eingestellte Führungsdeck. Andere
  Decks bleiben sichtbar, wenn sie einen Track melden.
- **Protokol:** Art-Net auf UDP `6454`, Universe `0`. Mit dem optionalen
  `PRODJ_DJAY_OSC_MIRROR=true` empfängt Protokol zusätzlich eine unveränderte
  Kopie der vom Recorder dekodierten UDP-Pakete auf OSC-Port `10001` am selben
  Mac. Das lokale NDJSON bleibt redigiert.
- **Lighting:** Nur Beats des Führungsdecks schalten Muster weiter. Ein
  Abschnitt greift auf Beat 1. Für spät gemeldete Abschnittswerte berücksichtigt
  der Adapter die nächsten 40 ms. Pause hält die Lichtstimmung, und ein Seek
  setzt die Beat-Synchronisierung bis zur nächsten beobachteten Beatgrenze
  zurück. Ausbleibende OSC-Daten führen nach rund 1,5 s zum Blackout.
- **Quellwechsel:** `PUBLIC_PRODJ_LIVE_SOURCE=prodj-link` wählen und neu starten.
  Das ist auch der Standard ohne Einstellung. `?source=replay` bleibt eine
  Wiedergabe im Browser. Der bestehende Art-Net-Sender folgt der serverseitig
  gewählten Live-Quelle.

Absolute Track-Beats und vollständige Trackanalysen bleiben für OSC unbekannt.
Die Showtec-Ausgabe verwendet weiterhin ihren eigenen Schalter
`ARTNET_SHOWTEC_ENABLED`. Der Pilot ist eine Entwicklungsfunktion.
