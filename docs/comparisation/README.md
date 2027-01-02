# Vergleich ProDJ Link von Pioneer DJ und djay Pro OSC für das Lighting

Stand 2. Dezember 2026

**Für den heutigen Showbetrieb mit dem XDJ-XZ bleibt Pro DJ Link die stärkere
Quelle.** Die automatische Deckauswahl, die rekordbox-Trackanalyse und die
RGBW-Ausgabe sind im bestehenden Aufbau erprobt. **Für einen Softwarepilot
mit djay Pro ist OSC die bessere Grundlage.** Live-Pegel, Fader und Neural Mix
liefern zusätzliche Möglichkeiten für musikalisch reagierendes Licht. Der
djay-Eingang ist als wählbarer Pilot für Vorschau und Art-Net mit manuell
festgelegtem Führungsdeck umgesetzt. [Projektstand](../../README.md#aktueller-stand) · [OSC-Pilot](../djay-pro-osc/README.md#osc-pilot-in-prodj-beats) · [Lichtausgabe im Dev-Server](../../src/infrastructure/protokol-monitor.ts)

## Unser Use Case

Acht Ape-Labs-RGBW-Spots sollen ohne manuelles Auslösen jeden Beat betonen,
Szenen auf der Eins wechseln und bei Übergängen dem vorgesehenen Deck folgen.
Phrasen, Mood, Bank und Track-Dynamik bestimmen Farben und Laufmuster.
Protokol zeigt die Art-Net-Werte lokal. Im Hardwarebetrieb gehen die Frames
über Showtec NET-2 und Ape Labs Connect an die Spots. Diese Ausgabekette lässt
sich für beide Datenquellen nutzen, sobald sie dieselbe Lichtlogik versorgen.
[ProDJ Beats](../../README.md) · [LightingMonitor](../../src/application/lighting-monitor.ts)

## Vergleich der Datenquellen

| Für das Lighting | Pro DJ Link im XDJ-XZ-Aufbau | djay Pro über OSC |
| --- | --- | --- |
| **Beat, Takt und Tempo** | Beat-Paket am Beatbeginn, Beat im Takt, effektives Tempo und Pitch. Die Bridge kann mit Status- und Analysedaten auch den absoluten Track-Beat liefern, soweit er bekannt ist. [Paketanalyse](https://djl-analysis.deepsymmetry.org/djl-analysis/beats.html) · [TypeScript-Adapter](../../src/infrastructure/prodj-deck-events.ts) | Laufende Zeit-, Takt-, Beat- und Phasenwerte sowie effektive `playback/bpm`. Beatwechsel aus den Zustandswerten erkennen. Takt und Beat im Takt sind dokumentiert, eine explizite absolute Track-Beatnummer bleibt offen. [OSC-Referenz](../djay-pro-osc/README.md#auswertung-in-prodj-beats) |
| **Führungsdeck und Mixübergabe** | Der gemeldete Tempo-Master gibt der Lichtlogik eine Taktquelle. On-Air meldet bei unterstützter Hardware zusätzlich den Kanalzustand. [alphatheta-connect](https://github.com/chrisle/alphatheta-connect) · [Projektstand](../../README.md) | `playing`, Crossfader, Kanal-Fader und bei unterstütztem USB-MIDI-Mixer auch der externe Kanal-Fader helfen bei der Deckauswahl. Ein direktes Master- oder On-Air-Signal ist in der Referenz offen. Bei zwei laufenden Decks braucht die Lichtlogik eine manuelle Auswahl oder eine ausdrücklich geprüfte Auswahlregel. [OSC-Referenz](../djay-pro-osc/README.md) |
| **Abschnitte und Cues** | Soweit verfügbar liefern rekordbox-Analysedaten Phrasen mit Startbeat und Länge, Mood und detaillierte Waveform. Die Lichtlogik nutzt die Analyse unter anderem für abschnittsabhängige Muster sowie Helligkeit und Sättigung. [DJ-Link-Metadatenanalyse](https://github.com/Deep-Symmetry/dysentery/blob/main/doc/modules/ROOT/pages/track_metadata.adoc) · [Lichtlogik](../../src/domain/lighting.ts) | `segment/type` und `segment/upcomingType` liefern aktuellen und nächsten Abschnitt. Damit ist eine Szene vorwählbar. Aus der Ansage allein ergibt sich kein terminierter Countdown. Phrasendatei, Abschnittsgrenzen und Abschnittslängen sind in der OSC-Referenz offen. [OSC-Referenz](../djay-pro-osc/README.md) · [Gemessene Abschnittswechsel](../../src/infrastructure/recordings/README.md#section-changes) |
| **Trackwechsel und Bank** | Die Bridge ordnet Daten über `{ id, player, slot }` zu. Die bestehende Cache-Bank setzt exakte Metadaten und den vollständigen Phrasen-Fingerabdruck einer bestätigten Bibliotheksidentität voraus. [Projektstand](../../README.md) · [Eventvertrag](../../src/domain/events.ts) | Ladezustand, Titel, Artist, Dauer und Basis-BPM sind verfügbar. Der lokale Metadaten-Cache stellt die Anzeige bei plausibler Deckposition wieder her. Für die bestehende Bankzuordnung fehlt der über die Quelle bestätigte Phrasen-Fingerabdruck. [OSC-Recorder und Cache](../../src/infrastructure/recordings/README.md#djay-pro-osc) |
| **Live-Dynamik und Eingriffe** | Waveform-Dynamik ist im XDJ-XZ-Aufbau nutzbar. Kanalpegel, Master-Level-Regler und Beat-FX-Einstellungen liest das Projekt an diesem Gerät bislang nicht aus. [Projektstand](../../README.md) | Live-Meter in dB vor Kanal-Fader und Limiter, Fader, EQ, Filter, Loop, FX und Stem-Mix sind dokumentiert. Im Vite-Log sind der Peak des abgeschlossenen Beats und der aktuelle Crossfader-Stand umgesetzt. Aus dem Vor-Fader-Pegel allein lässt sich der Publikumsmix nicht ablesen. [OSC-Referenz](../djay-pro-osc/README.md) · [OSC-Recorder](../../src/infrastructure/recordings/README.md#djay-pro-osc) |
| **Aufbau und Abhängigkeiten** | Proprietäres DJ-Netzwerk mit kompatiblen Geräten, beim Projekt über Ethernet und alphatheta-connect angebunden. Für die eigene Art-Net-Ausgabe nutzt ProDJ Beats die im Projekt vorhandene Lichtlogik. [XDJ-XZ](https://www.pioneerdj.com/en/news/2019/xdj-xz-professional-all-in-one-dj-system/) · [TypeScript-Empfänger](../user-manual/README.md#einrichtung-und-start) | Die DJ-App sendet OSC per UDP. Auf demselben Mac reichen djay und der lokale Empfänger. Andere OSC-Anwendungen können dieselben Daten nutzen, wenn sie djays Adressen verstehen oder umsetzen. Für die Bewertung zählen Zusatzhardware und Integrationsaufwand. Die djay-Lizenz ist separat zu betrachten. Für beide Varianten ist der vorhandene Art-Net-Ausgang vorgesehen. Abo- und Anschaffungspreise sind in dieser Bewertung offen. [Algoriddim-Handbuch](https://help.algoriddim.com/user-manual/djay-pro-mac/settings/osc) |
| **Live-Ansicht im Browser auf einem zweiten Gerät** | ProDJ Beats bezieht die Daten über den zentralen TypeScript-Empfänger. Ein weiterer Rechner oder ein Tablet im LAN öffnet die Web-App und zeigt Decks und Lighting-Vorschau live an. Ein Browser genügt. [Einrichtung und Start](../user-manual/README.md#einrichtung-und-start) | djay sendet OSC lokal an ProDJ Beats. Ein weiterer Rechner oder ein Tablet im LAN öffnet dieselbe Web-App und sieht die Decks und die Lighting-Vorschau mit dem eingestellten Führungsdeck. Ein Browser genügt. [OSC-Pilot](../djay-pro-osc/README.md#osc-pilot-in-prodj-beats) |
| **Parallele Auswertung von Rohdaten** | Im Projekt ist ein TypeScript-Prozess der direkte Empfänger. Pro DJ Link sendet Beats im Broadcast und stellt weiteren Status für angemeldete Geräte mit eigener Player-Nummer bereit. Die Einschränkung auf eine Bridge beschreibt unseren Aufbau. [Beat-Pakete](https://djl-analysis.deepsymmetry.org/djl-analysis/beats.html) · [Gerätestatus](https://djl-analysis.deepsymmetry.org/djl-analysis/vcdj.html) | Ein OSC-Relay kann denselben DJ-Datenstrom gleichzeitig an Lighting, Visuals und Monitoring auf verschiedenen Geräten weitergeben. djay Pro konfiguriert dazu eine Ziel-IP und einen Zielport. Der vorhandene Pilot spiegelt bereits lokal an Protokol. Wer OSC-Rohdaten direkt auf mehreren Geräten im LAN auswerten will, braucht ein entsprechend konfiguriertes Relay. [Algoriddim-Handbuch](https://help.algoriddim.com/user-manual/djay-pro-mac/settings/osc) · [OSC-Pilot](../djay-pro-osc/README.md#osc-pilot-in-prodj-beats) |

### Was wir gemessen haben

- **OSC-Empfang:** Im archivierten Mitschnitt kamen rund 49 Bundles pro Sekunde
  an. Algoriddim dokumentiert 60 Hz für Positions- und Pegeldaten. Die Ursache
  der Differenz und die Zeit vom hörbaren Beat bis zur Leuchte sind offen.
  [OSC-Aufzeichnungen](../../src/infrastructure/recordings/README.md#observed-osc-addresses) · [Algoriddim-Handbuch](https://help.algoriddim.com/user-manual/djay-pro-mac/settings/osc)
- **Cue-Vorlauf:** Im archivierten Abschnittstest betrug der Vorlauf bei sechs
  Übergängen 8,99 bis 36,09 s (4–16 Takte). Die Bestätigung lag rund 4 ms vor bis
  26 ms nach dem ersten empfangenen Beat-1-Bundle. Das heutige ±40-ms-Fenster
  ordnet Meldungen im Vite-Log zu. Für die Lichtausgabe ist damit kein fester
  Auslösezeitpunkt nachgewiesen. [Abschnittsmessung](../../src/infrastructure/recordings/README.md#section-changes) · [Messdaten](../../src/infrastructure/recordings/djay-osc-segments.json)
- **Live-Licht:** Der Pfad vom XDJ-XZ über ProDJ Beats und Art-Net zu den
  RGBW-Spots ist im vorhandenen Aufbau erprobt. Im djay-Pilot reagierte der
  lokale Art-Net-Monitor (Universe 0) auf Deck 1. Bei 79 Beats von Deck 2 allein
  blieben seine RGBW-Werte auf null. Ein Test von djay bis zu den Spots steht aus.
  [Projektstand](../../README.md) · [Aktuelle Eingangsquelle](../../src/infrastructure/protokol-monitor.ts)

## Gewichtete Nutzwertanalyse

Die Gewichtung ist eine Annahme für den beschriebenen Use Case. Die Skala reicht
von **1** (kaum nutzbar) über **3** (teilweise nutzbar) bis **5** (erfüllt das
Kriterium im betrachteten Aufbau). Je Kriterium ergeben sich Punkte aus
`Gewicht × Bewertung / 5`. Die Summe liegt bei maximal 100. Bei den Datenkriterien
zählen verfügbare und belegte Signale. Der Betriebsnachweis bewertet separat, was
in ProDJ Beats bereits vom Eingang bis zur Ausgabe erprobt ist.

| Kriterium | Show-Gewicht | Pro DJ Link (1–5) | djay OSC (1–5) | Begründung |
| --- | ---: | ---: | ---: | --- |
| Beat- und Taktsynchronität | 20 % | 5 | 4 | Beat-Ereignisse und absolute Beatposition gegenüber gut beobachteten Beatwechseln aus laufenden Zustandswerten. |
| Deckauswahl und Übergabe | 20 % | 5 | 2 | Erprobter Tempo-Master. Für OSC braucht es eine Regel, deren Verhalten im Mix zu prüfen ist. |
| Phrasen, Trackidentität und Bank | 20 % | 5 | 3 | Verfügbare Trackanalyse und verifizierte Bankzuordnung. OSC kann den nächsten Abschnitt ankündigen und Track-Metadaten liefern. |
| Live-Dynamik und Mixsteuerung | 15 % | 2 | 5 | Analysierte Dynamik beim XDJ-XZ. OSC liefert zusätzlich Pegel, Mixregler und Stem-Zustände. |
| Zusatzhardware und Portabilität | 10 % | 2 | 5 | Beide Quellen unterstützen die Live-Vorschau auf einem zweiten Gerät im Browser. Pro DJ Link setzt in unserem Aufbau das DJ-Netzwerk mit TypeScript-Empfänger voraus. djay-OSC läuft lokal und lässt sich über ein Relay gleichzeitig an mehrere Anwendungen und Geräte verteilen. |
| Durchgängiger Betriebsnachweis | 15 % | 5 | 2 | RGBW-Ausgabe mit Pro DJ Link erprobt. Der djay-Pilot ist bis zum lokalen Art-Net-Monitor belegt. Der Test mit den realen Spots steht aus. |
| **Gewichteter Nutzwert** | **100 %** | **85/100** | **67/100** | **Pro DJ Link führt im heutigen Showbetrieb.** |

**Gewichtung für einen Softwarepilot.** Wenn Hardwareunabhängigkeit und
Live-Eingriffe im Vordergrund stehen, ergibt dieselbe Bewertung mit den
Gewichten `15 / 10 / 10 / 25 / 30 / 10 %` in Tabellenreihenfolge **67/100 für
Pro DJ Link** und **81/100 für djay OSC**. Der höhere Pilotwert bewertet die
Eignung für diesen Entwicklungszweck. Die Freigabe für die Show braucht einen
eigenen Betriebsnachweis.

## Konsequenz für ProDJ Beats

1. **Showbetrieb:** Den XDJ-XZ-Pfad für automatische Deckübergabe und die
   bestehenden rekordbox-Banken einsetzen.
2. **OSC-Pilot:** Die alternative Quelle mit manuellem Führungsdeck kann Beats
   und Abschnittswechsel an dieselbe Session und Lichtlogik liefern. Für den
   gemessenen Kanalpegel kommt später eine separate Helligkeitssteuerung infrage.
3. **Abnahme vor automatischem Betrieb:** Mit einem und zwei laufenden Decks
   Cue auf Beat 1, Deckwechsel, Pause, Seek, Loop, Trackwechsel und Signalverlust
   prüfen. Aufeinanderfolgend Protokol und die echten Spots kontrollieren.
   Timing erst mit einem Vergleich von hörbarem Beat und Lichtreaktion bewerten.

Für eine vollwertige Ablösung im Showbetrieb sind vor allem die verlässliche
Deckübergabe und der Umgang mit fehlender rekordbox-Phrasen- und Bankzuordnung zu
klären. Für eine lokal erprobte, beat- und abschnittsabhängige Lichtshow mit
manuell gewähltem Deck kann der OSC-Pilot früher nutzbar sein.
