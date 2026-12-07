# ProDJ Beats

*Orchestrating Music, Light & Visuals*

**DJ und Light Jockey (LJ) gestalten den Abend gemeinsam.** ProDJ Beats soll
beide dabei unterstützen, Musik, Lichtstimmungen und Video aufeinander
abzustimmen.

**The DJ and light jockey (LJ) shape the night together.** ProDJ Beats aims
to help them combine music, lighting and video in a live performance.

**[Deutsch](#deutsch) · [English](#english)**

**Fortschritt / Progress · 14.11.2026:** [Aktueller Stand](#aktueller-stand) · [Current status](#current-status)

![ProDJ Beats: Live-Anzeige mit zwei Decks und Mixer-Masterdaten / Live display with two decks and mixer master data](docs/images/prodj-beats-live.png)

*Live-Daten eines XDJ-XZ im Browser: zwei Decks und Tempo-Master im Überblick.
Geräteadressen sind für diesen Screenshot ausgeblendet.*

*Live XDJ-XZ data in the browser: two decks and the tempo master at a glance.
Device addresses are hidden in this screenshot.*

![Adaptive Lighting-Vorschau mit acht RGBW-Spots / Adaptive lighting preview with eight RGBW spots](docs/images/prodj-beats-lighting-preview.jpg)

*Früherer Entwicklungsstand: Gruppenwechsel in einer Verse-Phrase bei 126,13 BPM.
Mood und Phrase steuern die Effektgeschwindigkeit; neue Profile greifen auf
Beat 1. Der Screenshot zeigt die acht virtuellen Spots ohne lokale Geräteadressen.
Die Browseransicht ist eine Vorschau ohne eigene Hardware-Ausgabe.*

*Earlier development stage: group exchange during a verse at 126.13 BPM. Mood and
phrase control effect speed; new profiles take effect on beat 1. The screenshot
shows the eight virtual spots without local device addresses. The browser view
is a preview with no hardware output of its own.*

![Pioneer DJ XDJ-XZ im Einsatz / Pioneer DJ XDJ-XZ in use](docs/images/xdj-xz-hardware.jpg)

*Die Hardware hinter den Live-Daten: der XDJ-XZ im Einsatz. ProDJ Beats ergänzt
sein eingebautes Display um eine größere Browseransicht.*

*The hardware behind the live data: an XDJ-XZ in use. ProDJ Beats complements
its built-in display with a larger browser view.*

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

**Heute** liegt der Schwerpunkt auf Live-Daten und Lichtsteuerung. ProDJ Beats
nutzt [beat-link von Deep Symmetry](https://github.com/Deep-Symmetry/beat-link)
für Pro DJ Link und kann alternativ OSC-Daten von djay Pro verarbeiten.
Die Browseransicht ergänzt vorhandene DJ-Hardware, etwa auf einem Tablet.
Welche Funktionen bereits geprüft sind, beschreibt der [aktuelle Stand](#aktueller-stand).

Live und Replay verwenden dieselbe Logik. Je nach Quelle stehen Tempo-Master,
Beats, Trackposition und vorhandene rekordbox-Analysedaten wie Mood, Phrasen
und Waveform zur Verfügung. Daraus berechnet ProDJ Beats Lichtmuster, Timing,
Überblendungen und Helligkeit. Die Waveform beschreibt die relative Dynamik
des Tracks. Der tatsächliche Mixer-Ausgangspegel lässt sich daraus nicht ablesen.

Die Lichtberechnung arbeitet unabhängig von Gerätemikrofonen und eingebauten
Sound-to-Light-Programmen. Fehlende Daten bleiben erkennbar. Die Vorschau
zeigt das Ergebnis im Browser. Separat aktivierte Ausgabeadapter übersetzen
die berechneten Werte in das jeweilige Geräteformat. Jede neue Anbindung
und Hardware-Ausgabe erfordert eine eigene Prüfung.

ProDJ Beats soll bewährte DJ-Hardware länger und vielseitiger nutzbar machen.
Das Projekt ist unabhängig von AlphaTheta und Pioneer DJ.

### Aktueller Stand

Der Prototyp wurde mit einem **XDJ-XZ** live geprüft. Die Oberfläche zeigt,
soweit vom Gerät und vom geladenen Track verfügbar:

- Tracktitel, Interpret, Album und Cover.
- Wiedergabestatus, Laufzeit und Restzeit; rote Restzeitanzeige ab 20 Sekunden.
- BPM, Beat im Takt, absolute Track-Beatposition, übermittelter Mood und musikalische Phrasen.
- Tempo-Master mit effektivem Tempo, Grund-BPM, Pitch und Sync-Status.
- Beat-Anzeige 1–4, gemeldete Masterübergaben und On-Air-Kanäle.
- Acht virtuelle RGBW-Spots: links und rechts je vier, synchron zum Tempo-Master.
- Effektive Lighting-Bank mit Herkunft: Player / ProDJ Link oder SQLite-Cache,
  einschließlich ursprünglicher Player-Bank.
- Optionale Art-Net-Ausgabe mit Senderstatus in der GUI und externem Monitoring
  der DMX-Kanalwerte.
- Verbundene Geräte und deren vom Netzwerk gemeldete Adressen.
- Aufklappbare Verbindungsdiagnose: Bridge-Adapter, Playernummer, Statussenden
  und Empfang von Ankündigungen, Status, Beats und Metadaten.

Live-Daten und Fixture-Replay verwenden denselben Eventvertrag und dieselbe
Zustandsverarbeitung. Das synthetische Browser-Replay läuft in Echtzeit über
32 Beats und zeigt drei Phrasenwechsel; ein Neuladen startet es erneut. Replay
ermöglicht Entwicklung und Tests ohne DJ-Hardware.
Unbekannte Werte bleiben als solche erkennbar.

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
  sichern die Zuordnung. Im lokalen Abgleich entstanden 582 Verknüpfungen;
  578 sind eindeutig, vier mehrdeutige Treffer bleiben ausgeschlossen. Private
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
keine Audiopegelmessung. Die weitere Nutzung der **RB-DMX1** ist ein
Untersuchungsthema; eine Integration ist noch nicht umgesetzt.

### Lighting-Vorschau

Die Kopfzeile zeigt „Software Analyse“ sowie das konfigurierte Gerät für den
Hardware-Output mit IP-Adresse. Dafür lokal in `.env.local`
`PUBLIC_LIGHTING_DEVICE=Showtec NET-2` und `PUBLIC_LIGHTING_ADDRESS=<Controller-IP>`
setzen. Die Datei bleibt außerhalb von Git; die Werte sind im Browser sichtbar.
Port 1 ist als Output, Port 2 als Input vorgesehen. Diese Anzeige aktiviert keine
Hardware-Ausgabe und bestätigt weder Verbindung noch Empfang von Lichtdaten.

#### Optionales Showtec-Ziel (standardmäßig deaktiviert)

Der bestehende zentrale Sender kann zusätzlich zum lokalen Protokol-Monitor
identische Frames per Unicast an einen Showtec NET-2 senden: UDP 6454,
**Port-Address / Universe 1**, passend zu Port 1 mit Network 0 / Primary 1.
Port 2 bleibt Input; das Projekt liest dessen Eingang noch nicht ein.
Die acht Ape-Labs-Geräte müssen im passenden RGBW-16-Bit-Modus und auf den
unten dokumentierten Startadressen eingerichtet sein.

Erst nach bestätigter Controller-IP und ausdrücklicher Freigabe in `.env.local`
aktivieren (Platzhalter ersetzen; dies startet beim nächsten Dev-Start echte Ausgabe):

```dotenv
ARTNET_SHOWTEC_ENABLED=true
ARTNET_SHOWTEC_ADDRESS=<Controller-IP>
ARTNET_LOCAL_ADDRESS=<Ethernet-IP des Entwicklungsrechners>
```

Ohne exakt `true` wird kein Hardware-Socket geöffnet, auch kein Blackout gesendet.
Zum Deaktivieren `ARTNET_SHOWTEC_ENABLED=false` setzen. Änderungen am Sender
über den gemeinsamen Vordergrundbefehl `npm run dev` im VS-Code-Terminal neu
laden; keinen zweiten Prozess starten. Der Sender verwendet einen freien lokalen
UDP-Port, sodass Protokol weiterhin 6454 belegen kann. Er sendet mit 30 Hz,
nutzt dieselbe Session und Lighting-Berechnung und sendet beim regulären Beenden
einen Null-Frame an die geöffneten Ziele. In der Automatik erzeugt ein
Verbindungsverlust zur Bridge einen Null-Frame. Ein UDP-Fehler stoppt weitere
Showtec-Sendeversuche bis zum Neustart;
bei Netzwerkausfall oder hartem Prozessabbruch ist Blackout nicht garantiert.

Die GUI liest den tatsächlichen Senderstatus über den bestehenden Dev-Server:
deaktiviert, bereit, UDP gesendet, Fehler oder beendet. Status und Fehler
gehören zum Live-Sender; Replay im Browser aktiviert oder steuert ihn nicht.
UDP-Erfolg bestätigt keinen Empfang am Controller. Der statische Build enthält
keinen Sender und meldet dessen Status als nicht verfügbar.

#### DMX Control

Unter `/dmx/` steuert der LJ im Modus **Manuell** RGBW und Helligkeit je Spot
oder für die Gruppen Links und Rechts. Gruppenregler setzen den jeweiligen
Wert an allen Spots der Gruppe. Der Handbetrieb arbeitet auch ohne DJ-Quelle.
Beim Wechsel zu **Automatik** übernimmt die konfigurierte Live-Quelle wieder.
Master-Dimmer und Blackout wirken in beiden Modi. Blackout sendet Null-Frames,
bis er in der Konsole aufgehoben wird. Beim regulären Beenden geht ebenfalls
ein Null-Frame an die geöffneten Ziele.

Modus und Regler gelten für den gemeinsamen Dev-Sender und bleiben bis zum
Neustart erhalten. Der Sender startet in Automatik mit Master-Dimmer 100 %,
aufgehobenem Blackout und dunklen manuellen Spots. **Ausgabe** zeigt das
serverseitig konfigurierte Interface und dessen Status. Zurzeit steht der
Showtec NET-2 auf Universe 1 zur Verfügung. Die Hardware-Freigabe erfolgt über
die Serverkonfiguration. Unter **Monitoring** lässt sich Protokol oder eine
andere Art-Net-App auswählen. Diese empfängt die DMX-Kanalwerte auf dem
Dev-Rechner unter `127.0.0.1:6454` (Universe 0). Die Regler stehen im statischen
Build nicht zur Verfügung. [vLight](https://github.com/kryops/vlight) diente als
Bedienvorbild.

Vorschau und Ausgabe verwenden dasselbe Ape-Labs-RGBW-16-Bit-Profil mit der
DMX-Reihenfolge Rot grob/fein, Blau grob/fein, Grün grob/fein, Warmweiß grob/fein.
Die Vorschau übernimmt Dimmung und 16-Bit-Quantisierung aus dem Encoder und
wandelt die resultierenden linearen Pegel für den Bildschirm nach sRGB um.
Warmweiß wird nur angenähert; eine gemessene LED-/Display-Farbkalibrierung ist
damit nicht gegeben. Die Hardware-Werte werden durch die Bildschirmumrechnung
nicht verändert.

Vier gleich breite Ringe zeigen von außen nach innen die Intensität von Rot,
Grün, Blau und Warmweiß. Jeder Farbbogen beginnt oben und wächst im Uhrzeigersinn
proportional zum 16-Bit-Wert seines Kanals. Feine Striche markieren Zehntel
des Umfangs. Der übrige Teil bleibt dunkelgrau. Hinter der
DMX-Startadresse erscheint die RGB-Mischung oder Warmweiß. Sind alle Kanäle aus,
bleibt die Mitte schwarz.
Darunter steht die Kennung L1–L4 oder R1–R4. Analyse und Art-Net-Ausgabe
stehen rechts auf 20 % der verfügbaren Breite. Bis einschließlich 1100 Pixel
Fensterbreite erscheinen sie unter der Vorschau. Unter „Track“ steht der Titel
der Tempoquelle oder des konfigurierten djay-Führungsdecks. Fehlt der Titel,
erscheint ein Gedankenstrich.
Die Spotfarben zeigen die Software-Vorschau der gewählten Quelle. Die
gesendeten Kanalwerte prüfst du mit Protokol oder einer anderen Art-Net-App.
Der gemeinsame Senderstatus zeigt den Ausgabemodus, die konfigurierte
Automatikquelle und einen aktiven Blackout.

Bei Pro DJ Link zeigt das Peakmeter „Song-Energie“ unter den Spots die Energie
an der aktuellen Trackposition des Tempo-Masters. Der grüne Balken zeigt die
über zwei Sekunden geglättete Energie. Der weiße Strich markiert die höchste
Waveform-Spitze der letzten 300 ms. Die Skala bezieht sich auf die maximale
Waveform-Höhe und erlaubt keine Aussage über den Live-Pegel am Mixer in dB.
Bei Pause bleibt der Wert an der Trackposition stehen. Fehlen Waveform oder
Position, bleibt die Anzeige leer.

Für Diagnosen liefert `/api/lighting-output` weiterhin die 16-Bit-Kanalwerte
und den Framezähler. Der Browser erhält den Senderstatus über
`/api/lighting-output/events` per SSE mit bis zu 30 Hz. Für langsame Clients
bleibt nur der neueste ausstehende Stand erhalten. Bei Verbindungsverlust
verbindet sich der Browser automatisch neu.

Bei `default` oder unbekannter Bank nutzen die Phrasen die bisherigen Farbpaare:
Intro/Outro Blau und Grün, Refrain Gelb und Rot, Break Rot und Blau sowie
Strophe beziehungsweise unbekannte Phrase Grün und Blau. Die Phrase bestimmt die räumliche Verteilung.
Eine separate, über zwei Sekunden geglättete Waveform-Energie steuert Sättigung
und eine auf ±8 Grad begrenzte Farbtonverschiebung; sie moduliert zudem die
dynamische Helligkeit dezent. Bei einer bekannten direkt anschließenden Phrase
wird die Helligkeit auf den letzten vier Beats schrittweise bis auf 70 %
zurückgenommen und zum Beginn der nächsten Phrase wieder freigegeben. Es handelt
sich um eine Amplitudennäherung, keine
Frequenz- oder Harmonieerkennung. Neue Farbziele werden ausschließlich auf
Beat 1 übernommen und weich überblendet. Fehlende Waveform-/Positionsdaten
verwenden neutrale Farben, ohne Energie zu erfinden. Live und Replay nutzen
dieselbe positionsbezogene Berechnung; der Geräte-/Trackwechsel setzt sie zurück.

Die effektive **Lighting-Bank** bestimmt die Grundpalette. Mood steuert die
Geschwindigkeit, Phrase die Inszenierung und Akzente innerhalb dieser Farbwelt.
Beispiel `mid · chorus · cool`: Blau/Violett statt Gelb/Rot, auf den Beats
abwechselnd alle acht Spots und Gruppenwechsel, mit weichen Übergängen. Ruhige
Phrasen werden entsättigt; der Chorus erhält stärkere, weiterhin verwandte Akzente.
Diese ProDJ-Beats-Zuordnungen bilden keine originalen rekordbox-Makros nach:

| Bank | Ergänzung zu Phrase, Mood und Energie |
| --- | --- |
| `default`, unbekannt oder fehlend | Bisheriges Verhalten unverändert |
| `cool` / `warm` | Blau/Cyan/Violett beziehungsweise Amber/Orange/Gold, weiche Übergänge und zurückhaltendere Pulse |
| `natural` | Grün/Mint/Oliv, reduzierte Sättigung, weichere Übergänge und Pulse |
| `hot` / `vivid` | Rot/Orange/Magenta beziehungsweise Cyan/Violett/Magenta, weiche Übergänge |
| `subtle` | Pastellblau/Lavendel, reduzierte Sättigung, doppelte Schrittlänge, lange Überblendungen, halbe Pulsstärke |
| `club-1` | Blau/Indigo/Violett, etwas satter, weichere Übergänge und gedämpfte Pulse |
| `club-2` | Violett/Türkis/Magenta, doppelte Schrittlänge, weichere Übergänge und Pulse |

Bankänderungen werden wie Mood und Phrase erst auf Beat 1 übernommen. Keine Bank
beschleunigt die Schritte gegenüber dem bestehenden Profil; Schrittlängen bleiben
auf 1–8 echte Beats begrenzt. Die Energieverschiebung bleibt zusätzlich auf ±8 Grad
um die jeweilige Bankpalette begrenzt. Es gibt keine zufälligen Farbwechsel,
zusätzlichen Strobo-Impulse oder Auswertung eines Gerätemikrofons. Die Bank in der
Player-Card zeigt Wert und Herkunft; ein noch ausstehender Stilwechsel wartet
auf Beat 1. Live, Replay, Vorschau und DMX verwenden denselben Stilfluss.

#### Persistente lokale Lightingdaten

Fehlende rekordbox-Lightingzuordnungen können in `data/lighting.sqlite` lokal
persistiert werden. Der Cache enthält Track-/Phrasenzuordnungen und Makrodaten
mit Herkunft und SHA-256; Originaldatenbanken werden ausschließlich lesend
geöffnet. Private Datenbankdateien bleiben außerhalb von Git. Schema, Importer
und synthetische Regressionstests sind Teil des Projekts.

```sh
npm run lighting:import -- /path/to/snapshot/user.db3 /path/to/snapshot/macro.db3
npm run bridge:build
npm run lighting:sync -- /path/to/snapshot/master.db /path/to/rekordbox/share
```

Der Bibliotheksabgleich ergänzt weitere Zuordnungen über lokale Bibliotheks-IDs,
exakte Metadaten und die zugehörigen Analysedateien. Bei verschlüsselten Snapshots
werden SQLCipher und `REKORDBOX_DB_KEY` benötigt; Schlüssel bleiben außerhalb des
Repositories und der Logs. Der Offline-Indexer startet keine Dienste.
Identische Snapshots werden übersprungen, fehlerhafte Aktualisierungen vollständig
zurückgerollt. Live und Replay verwenden denselben Anreicherungsfluss: Nur wenn
Titel, Künstler, exakte Dauer und SHA-256 der vollständigen Phrasen einer einzigen
bestätigten Bibliotheksidentität entsprechen, übernimmt Lighting deren Cache-Bank.
Die Player-Card zeigt „SQLite cache“ sowie die ursprüngliche Player-Bank; ohne
Treffer bleibt „Player / ProDJ Link“ maßgeblich. Änderungen greifen weiterhin auf
Beat 1. Der Laufzeitzugriff öffnet ausschließlich den Cache lesend; er importiert
nichts und greift nicht auf Originaldatenbanken zu. Nach erstmaligem Anlegen des
Caches den gemeinsamen Dev-Prozess neu starten. Siehe [Cache-Format und Import](data/README.md).

Die acht virtuellen RGBW-PAR-Spots ergänzen die Track-Anzeige um:

- **Fanning:** gespiegelte Lichtfolgen mit Hin- und Rücklauf.
- **Weiche Überblendungen:** Farben und Helligkeiten wechseln fließend zwischen
  den Beat-Ereignissen; die musikalische Phrase bestimmt die Farbpalette.
- **Beat-Pulse:** Helligkeitsimpulse im Mastertempo: Beat 1 ist betont, Beat 3 je nach Phrase leicht hervorgehoben. Intro, Outro und Break bleiben gleichmäßiger als Strophe und Chorus. Das sind Taktakzente, keine Erkennung von Kick oder Snare.

Die Lichtfläche reicht von L1 links außen über L4 und R1 in der Mitte bis R4
rechts außen. Die Bank liefert Grund- und Akzentfarbe. Auf Beat 1 übernimmt
die Vorschau Änderungen an Phrase, Bank, Mood und Energie. Neue Farben
blenden über zwei Beats ein, unabhängig von den Bewegungsschritten.
Die Farbseiten bleiben auch über Beat 16 hinaus stabil. Mood beeinflusst
Geschwindigkeit und Sättigung, die verfügbare Energie auch Farbe und Helligkeit.

| Phrase | Farbverteilung und Bewegung |
| --- | --- |
| Intro / Outro | Gespiegeltes Lauflicht in der Grundfarbe. L2 und R3 leuchten beim Durchlauf sanft warmweiß (35 % vor dem Dimmen). |
| Verse | Gespiegelter Farbverlauf mit Gruppenwechseln. L3 und R2 übernehmen Warmweiß abhängig von der Song-Energie (20–50 % vor dem Dimmen). |
| Bridge | Verlauf von L1 bis R4 mit denselben Warmweiß-Akzenten wie in der Strophe. |
| Break | Gedimmtes Warmweiß auf allen acht Spots. |
| Chorus / Drop | Auf Beat 1 und 3 wandert ein kräftiger Warmweiß-Akzent paarweise von innen nach außen. Die Reihenfolge ist L4/R1, L3/R2, L2/R3, L1/R4. Im Chorus wechseln alle Spots und Gruppen, im Drop leuchten alle zusammen. |
| Buildup | Gespiegelter Verlauf, der sich von der Mitte nach außen aufbaut. |
| Andere oder fehlende Phrase | Gespiegelter Verlauf. Das Bewegungsmuster wechselt alle vier Takte zwischen Lauflicht, Gruppen und allen Spots. |

Pro Spot sind RGB und Warmweiß gegenseitig ausgeschlossen. Beim Wechsel
blendet der Spot kurz über Schwarz. Bei einem Phrasenwechsel wechseln die
Paare zeitversetzt von innen nach außen. Sobald der innere Ring Warmweiß
anzeigt, sind die drei RGB-Kanäle dieses Spots auch im Art-Net-Frame null.

Das [Lighting-Replay](http://localhost:4325/lighting/?source=replay)
zeigt Intro, Strophe, Break und Chorus mit synthetischen Daten. Neu laden
startet den Durchlauf erneut. Die Art-Net-Quelle bleibt dabei unverändert.

#### Adaptive Effektgeschwindigkeit

Die adaptive Geschwindigkeit nutzt das effektive BPM-Tempo: bei `mid` oder
unbekanntem Mood ein Schritt pro Beat im Chorus, alle zwei Beats in Intro/Outro
und Verse/Bridge, alle vier Beats im Break. Mood `low` verdoppelt die Schrittdauer,
`high` halbiert sie (begrenzt auf 1–8 Beats). Dies sind Gestaltungsregeln, keine
Audiopegelmessung. Mood wird unabhängig von Groß-/Kleinschreibung ausgewertet.
Neue Mood-/Phrasenprofile greifen erst auf Beat 1. Beat-Pulse bleiben an echte
Beats gebunden; langsamere Muster behalten ihre Überblendung über mehrere Beats.
Ohne weitere Beats klingt das Licht spätestens nach zwei Beatdauern aus.

Bei 120 BPM dauert ein Beat 500 ms: Mit Mood `mid` wechselt der Chorus alle
500 ms, eine Verse alle 1.000 ms und ein Break alle 2.000 ms. Musterbewegung,
Überblendungsdauer und Pulsstärke werden getrennt gesteuert; ruhigere Phrasen
bekommen längere Übergänge und schwächere Pulse. Live und Replay berechnen
identische Bilder für dieselbe Ereigniszeit.

Am XDJ-XZ wurde mit Mood `mid` der langsamere Verse-Ablauf und der schnellere
Chorus live beobachtet; der Profilwechsel Verse → Chorus griff auf Beat 1.
Mood `low`/`high` und unbekannte Werte sind durch Regressionstests abgedeckt,
aber in dieser Live-Prüfung nicht als wechselnde Gerätewerte bestätigt.

Die Muster gehen mit weichen Überblendungen ineinander über. Die Oberfläche
zeigt das aktive Muster neben Tempo und Phrase an.

Live und Replay verwenden dieselbe Effektberechnung; die Animation berücksichtigt
auch die Replay-Geschwindigkeit. Echte Beat-Ereignisse synchronisieren die Effekte.
Ohne weitere Beats klingt das Licht aus, ohne selbstständig die Lichtfolge
fortzusetzen. Pause hält den Effekt; Master- und Trackwechsel setzen ihn bis zum
nächsten passenden Beat zurück. Bei Verbindungsverlust werden die Spots dunkel.

Das gemeinsame Lichtmodell verwendet normalisierte RGBW-Werte (Warmweiß) und
einen logischen Dimmer mit Fließkommapräzision. Das reine Ape-Labs-Fixture-Profil
für den **8-Kanal-/16-Bit-Modus** erzeugt acht Bytes in der Reihenfolge Rot grob/fein,
Blau grob/fein, Grün grob/fein, Warmweiß grob/fein gemäß der
[Herstellerbelegung](https://apelabs.com/de/manual/maxi/dmx.html).
Logischer Dimmer und Masterdimmer werden vor der abschließenden Quantisierung
auf alle vier Farbwerte angewendet; es gibt keinen eigenen Dimmerkanal.
Das Profil ist eine getestete Datenumrechnung ohne Patch oder Gerätekonfiguration.
DMX-Modus und Adressen werden später manuell eingestellt;
Standalone-Einstellungen, Presets, Gruppen und Pairing bleiben unberührt.

### Lokales Art-Net-Monitoring mit Protokol

Im bestehenden Astro/Vite-Entwicklungsprozess läuft ein einzelner Monitor-Sender.
Er liest die vorhandene Java-Bridge über `ws://127.0.0.1:8787/events` und verwendet
dieselbe Session und RGBW-Berechnung wie die Vorschau. Ein 30-Hz-Ausgabezyklus tastet
die Übergänge ab; ausschließlich echte Master-Beats schalten die Muster weiter.
Browser-Tabs und `?source=replay` steuern diesen Live-Monitor nicht.

Ziel ist fest **127.0.0.1:6454**, Art-Net **Universe 0**. In Hexler Protokol
ARTNET aktivieren und Universe 0 wählen. Die acht Profile belegen:

| Spot | DMX-Startadresse | Kanäle |
| --- | --- | --- |
| L1 | 1 | 1–8 |
| L2 | 9 | 9–16 |
| L3 | 17 | 17–24 |
| L4 | 25 | 25–32 |
| R1 | 33 | 33–40 |
| R2 | 41 | 41–48 |
| R3 | 49 | 49–56 |
| R4 | 57 | 57–64 |

Jedes Paket enthält 512 Kanalwerte; 65–512 bleiben 0. Protokol zeigt die einzelnen
8-Bit-Bytes, nicht automatisch den zusammengesetzten 16-Bit-Farbwert. Ohne Sync und bei Verbindungsverlust
werden Nullwerte gesendet. Fehlende weitere Beats lassen den letzten Puls ausklingen;
Pause hält entsprechend der gemeinsamen Lighting-Logik den Zustand.
Beim geordneten Beenden wird ein abschließendes Nullpaket gesendet.

Im Standardbetrieb bindet der Sender ausschließlich Loopback mit automatisch gewähltem Quellport,
weil Protokol den Standardport 6454 bereits belegt. Er öffnet keinen zusätzlichen
HTTP-/WebSocket-Server und sendet weder ins LAN noch per Broadcast. ArtPoll/Discovery
und ein vollständiger Hardware-Controller sind nicht Bestandteil dieses lokalen
Monitorbetriebs. Das oben beschriebene optionale Showtec-Ziel erweitert diesen
Standard ausdrücklich um eine LAN-Ausgabe. Änderungen der Entwicklungsintegration können einen Neustart über
`npm run dev` im bestehenden VS-Code-Terminal erfordern; keinen zweiten Start daneben
ausführen. Statischer Build und Preview starten keinen Monitor-Sender.

Der ArtDmx-Adapter prüft nullbasierte Port-Addresses (0–32767) und gerade
Nutzdatenlängen von 2–512 Bytes. Sequenzen laufen pro Port-Address von 1 bis 255
und dann auf 1. Loopback-UDP-Tests verwenden ausschließlich kurzlebige lokale Ports.
Ein erfolgreicher UDP-Send bestätigt nur die lokale Übergabe; den Empfang in
Protokol separat prüfen. Standalone-Einstellungen bleiben unberührt.

Die Vorschau steuert **keine Hardware** an. Die Anbindung physischer DMX-/Art-Net-
Ausgabe an die Anwendung, USB-Ausgabe und RB-DMX1-Integration sind noch offen.

### Waveform-Empfangsdiagnose (experimentell)

Die Java-Bridge fordert über den bestehenden beat-link-`WaveformFinder` die
Detail-Waveform an. Im gemeinsamen Dev-Terminal erscheinen `[waveform]`-Zeilen
mit Verfügbarkeit, Segmentzahl, Trackdauer und aktueller Positionszuordnung.
Die Diagnose wird zusätzlich dauerhaft in `apps/bridge/logs/events.jsonl`
gespeichert (Typ `waveform`, nur Log, keine Weiterleitung an die GUI).
Die Zuordnung prüft dieselbe Track-Identität `{id, player, slot}` wie die
Wiedergabeposition. Detaildaten haben 150 Segmente pro Tracksekunde; fehlende
Positionen und Positionen außerhalb der Waveform bleiben ungültig.
Pro geladenem Track werden höchstens drei gültige Positionsbeispiele im Abstand
von mindestens zwei Sekunden protokolliert. Bei Drei-Band-Waveforms wird derzeit
nur die Positionszuordnung geprüft, kein einzelner Höhenwert ausgegeben.
Am XDJ-XZ wurde der Empfang und die passende Cache-Positionszuordnung bestätigt.
Zusätzlich überträgt die Bridge einmal pro Track ein `waveformData`-Ereignis v2
mit Track-Identität, `sampleMs: 50` und Höhenwerten von 0 bis 31. Die vollständige
Analyse wird aus dem Cache gelesen, kein laufender Audio-Stream ausgewertet.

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
Java-Änderungen werden erst nach einem Neustart von `npm run dev` wirksam.

### Einrichtung und Start

Voraussetzungen: **Node.js ab 22.12**, **npm ab 9.6.5** und **JDK 21 oder neuer**.
Für Live-Daten muss der Rechner das ProDJ-Link-Netzwerk der DJ-Hardware erreichen.
Ein Tablet benötigt Zugriff auf den Rechner, der die Anwendung ausführt.

```bash
npm ci
npm run bridge:deps
npm run dev
```

`npm run bridge:deps` lädt die Java-Abhängigkeiten herunter. `npm run dev` baut
die Bridge und startet **Web-App und Java-Bridge gemeinsam im Vordergrund**.
Beide Logs erscheinen im selben Terminal; `Ctrl+C` beendet beide Prozesse.
`npm start` ist gleichwertig. Keinen zusätzlichen Bridge-Prozess daneben starten.

Für den experimentellen Mixer-On-Air-Empfang am XDJ-XZ im VS-Code-Terminal:

```sh
PRODJ_LINK_RECEIVER=typescript PRODJ_LINK_INTERFACE=en5 npm run dev
```

`en5` bezeichnet das Ethernet-Interface zum XDJ-XZ. Der Pilot verwendet die
freie Player-ID 3. Er liefert Geräte, Mixer-On-Air, Deckstatus, Beats, Tempo-Master
und Trackdaten über `/events`. Position und Track-Assets hängen von den gelesenen
Rekordbox-Analysedaten ab. Der Empfang benötigt weder JDK noch BPF-Zugriff. Die
Rekordbox-Abfragen verwenden ein natives SQLite-Modul. Java bleibt bis zur
vollständigen Hardware-Abnahme der Standardempfänger.

Im gemeinsamen Terminal zeigt die Bridge Position, Mixer, Master, On Air und
Diagnosen beim ersten Empfang und bei Änderungen. Bei pausierten Decks bleiben
identische Statusmeldungen still. Beats, Warnungen und Fehler bleiben sichtbar.
WebSocket und `apps/bridge/logs/events.jsonl` erhalten weiterhin alle Events.
Die Datei wächst daher auch im Leerlauf, solange Statusmeldungen eintreffen.

Vite empfängt djay-OSC auf `127.0.0.1:10000`, zeigt pro Beat und Deck eine Zeile
im selben Terminal und schreibt `.local/djay-osc.ndjson` fort. Details stehen bei
den [OSC-Aufzeichnungen](src/infrastructure/recordings/README.md#djay-pro-osc).
Der [OSC-Pilot](docs/djay-pro-osc/README.md#osc-pilot-in-prodj-beats) kann dieselbe
Quelle mit einem manuell gewählten Führungsdeck für Vorschau und Art-Net nutzen.

Öffne `http://localhost:4325/` oder im LAN `http://<LAN-Adresse>:4325/`.
Die Startseite zeigt für Pro DJ Link und djay Pro OSC getrennt, ob Daten
ankommen und ob der Master bzw. das Führungsdeck aktuelle Beats liefert.
Auch bei fehlenden Daten kannst du **Decks** (`/decks/`) oder **Lighting**
(`/lighting/`) öffnen. Die URL hält die Auswahl je Tab fest
(`?source=prodj-link`, `?source=djay-osc` oder `?source=replay`).
Der bisherige Link `/?source=replay` öffnet die Deck-Demo. Die Art-Net-Karte
und der feste Header führen zu **DMX Control** (`/dmx/`). Beim Wechsel zwischen
den Ansichten bleibt die Quellenauswahl im Tab erhalten. Die Automatikquelle
für die Art-Net-Ausgabe wird serverseitig konfiguriert.

Die Standardansichten passen bei einer Browserfläche von 1920 × 1080 ohne
Scrollen. Bei zusätzlichem Inhalt oder kleinerem Fenster scrollt nur der
Inhaltsbereich. Header und Footer bleiben sichtbar.

**Art-Net auf der Startseite.** Quelle, konfiguriertes Ziel und UDP-Versand
stehen getrennt von den Antworten der Netzwerkgeräte. Bei gesetzter
`ARTNET_LOCAL_ADDRESS` fragt der Dev-Server während einer geöffneten
Startseite alle 30 Sekunden per [ArtPoll](https://art-net.org.uk/downloads/art-net.pdf)
im zugehörigen IPv4-Subnetz nach Geräten. Die Suche läuft auch bei deaktivierter
Hardwareausgabe. Sie ändert weder Routing noch Lichtwerte oder das Sendeziel.
Für ältere Geräte mit Broadcast-Antworten benötigt sie UDP 6454 für jeweils
drei Sekunden. Belegt etwa Protokol den Port, zeigt die Seite den Konflikt an.

Jede Suche ersetzt die vorherige Liste. Ein Gerät kann mehrere Ports melden.
Eingang und Ausgang gelten aus Sicht des Geräts. Die Universen sind nullbasiert.
Aktivität ist die Meldung des Ports beim letzten Abruf. Erfolgreicher UDP-Versand
allein bestätigt keinen Empfang. Geräte ohne ArtPoll-Antwort bleiben unbekannt.

Bei Verwendung eines eigenen Hostnamens prüfe die
`allowedHosts`-Einstellung in `astro.config.mjs`.

Die Bridge bleibt auf den lokalen Rechner beschränkt und nutzt Port **8787**.
Der Browser verbindet sich über `/events`; der Dev-Server leitet diese
WebSocket-Verbindung an die Bridge weiter. Ein statischer Web-Build allein
liefert keine Live-Daten; ein Deployment benötigt zusätzlich die laufende Bridge
und einen entsprechenden WebSocket-Proxy.

Java-Änderungen benötigen einen Neustart von `npm run dev`. Änderungen an der
Weboberfläche werden während der Entwicklung über HMR aktualisiert. Mehrere
Netzwerkadapter im selben Subnetz können die Adapterwahl und den Empfang
beeinflussen; die Bridge protokolliert ihre gewählte Adresse und Playernummer.

### Entwicklung und Prüfung

```bash
npm test
npm run check
npm run bridge:test
npm run fixture:replay
npm run build
```

Die Tests prüfen Eventvalidierung, Zustandswechsel, Live-/Replay-Verarbeitung
und die Java-Bridge. Anonymisierte Hardware-Aufzeichnungen mit dokumentierter
Herkunft liegen unter [recordings](src/infrastructure/recordings/README.md).
Diagnosewerte beschreiben beobachteten Empfang seit Verbindung/Geräterückkehr,
keine garantierte Aktualität. Erfolgreiche Fixtures ersetzen keine Hardwareprüfung.
Projektregeln stehen in [AGENTS.md](AGENTS.md) und
[.github/copilot-instructions.md](.github/copilot-instructions.md).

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

**Today** the focus is on live data and lighting. ProDJ Beats uses the
[beat-link library by Deep Symmetry](https://github.com/Deep-Symmetry/beat-link)
for Pro DJ Link and can alternatively process OSC data from djay Pro. The
browser view complements existing DJ hardware, for example on a tablet.
See [current status](#current-status) for verified capabilities.

Live and replay share the same logic. Depending on the source, ProDJ Beats
uses the tempo master, beats, track position and existing rekordbox analysis
such as mood, phrases and waveform to calculate lighting patterns, timing,
fades and brightness. Waveform values describe relative track dynamics.
They cannot tell us the actual mixer output level.

Lighting calculations run independently of fixture microphones and built-in
sound-to-light programs. Missing data remains visible. The browser previews
the result. Separately enabled output adapters translate the calculated
values into each device format. Each new integration and hardware output
requires its own verification.

ProDJ Beats aims to extend the useful life and capabilities of existing DJ
equipment. The project is independent of AlphaTheta and Pioneer DJ.

### Current status

The prototype has been tested live with an **XDJ-XZ**. Where supported by the
device and loaded track, the interface shows:

- Track title, artist, album and artwork.
- Playback status, elapsed and remaining time; red remaining time at 20 seconds or less.
- BPM, beat within the bar, absolute track beat, reported mood and musical phrases.
- Tempo master with effective tempo, base BPM, pitch and sync status.
- A 1–4 beat indicator, reported master handoffs and on-air channels.
- Eight virtual RGBW spots: four on each side, synchronised to the tempo master.
- Effective lighting bank with its origin: player / ProDJ Link or SQLite cache,
  retaining the original player bank.
- Optional Art-Net output with sender status in the GUI and external monitoring
  of DMX channel values.
- Connected devices and their network-reported addresses.
- Expandable connection diagnostics: bridge adapter, player number, own status
  sending and reception of announcements, status, beats and metadata.

Live data and fixture replay share the same event contract and state handling.
The synthetic browser replay runs 32 beats in real time across three phrase
transitions; reload to restart. Replay supports development and testing without
DJ hardware. Unknown values remain visibly unknown.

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
  The local sync produced 582 mappings: 578 are unique, while four ambiguous
  matches remain excluded. Private library and cache files are not published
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
measurement of audio level. Further use of the **RB-DMX1** is under
investigation; integration has not been implemented.

### Lighting preview

The header shows “Software Analyse” and the configured hardware output device
with its IP address. Set `PUBLIC_LIGHTING_DEVICE=Showtec NET-2` and
`PUBLIC_LIGHTING_ADDRESS=<controller-IP>` in a local `.env.local` file.
The file stays out of Git; its values are visible in the browser.
Port 1 is designated as output and port 2 as input. This display does not enable
hardware output or confirm connectivity or receipt of lighting data.

#### Optional Showtec destination (disabled by default)

The existing central sender can additionally send identical frames to a Showtec
NET-2 via unicast UDP 6454, **Port-Address / Universe 1**, matching output port 1
with Network 0 / Primary 1. Port 2 remains an input; the project does not yet
consume it. The eight Ape Labs fixtures must use the matching RGBW 16-bit mode
and the start addresses documented below.

Only after verifying the controller IP and explicitly approving hardware output,
set the following in `.env.local` (replace placeholders; the next development
start will send real output):

```dotenv
ARTNET_SHOWTEC_ENABLED=true
ARTNET_SHOWTEC_ADDRESS=<controller-IP>
ARTNET_LOCAL_ADDRESS=<development-computer-Ethernet-IP>
```

Without the exact value `true`, no hardware socket opens and no hardware blackout
is sent. Set `ARTNET_SHOWTEC_ENABLED=false` to disable it. Reload sender changes
by restarting the shared foreground `npm run dev` in VS Code; do not start a
second process. An ephemeral local UDP port avoids conflicts with Protokol on
6454. Output runs at 30 Hz using the shared session and lighting calculation.
Orderly shutdown sends a zero frame to open destinations. Bridge disconnects
produce zero frames in Automatic mode. A UDP error stops further Showtec sends
until restart.
Network failure or abrupt process termination cannot guarantee blackout.

The GUI reads actual sender status from the existing development server:
disabled, ready, UDP sent, error or closed. Status and errors describe the
live sender; browser replay neither activates nor controls it. UDP success does
not confirm controller receipt. Static builds contain no sender and show its
status as unavailable.

#### DMX Control

Open `/dmx/` for manual RGBW and intensity per spot or for the Left and Right
groups. Group sliders set the selected parameter on every spot in the group.
Manual mode works without a DJ source. Switching to Automatic restores the
configured live source. Master dimmer and blackout apply in both modes.
Blackout sends zero frames until released in the console.

The development sender shares settings across all browsers until restart. It
starts in Automatic at 100% master dimmer, with blackout released and manual
spots dark. The **Output** dropdown shows the server-configured interface and
its status. The Showtec NET-2 uses Universe 1 and is enabled in the server
configuration. Use the **Monitoring** dropdown for Protokol or another Art-Net
app listening on `127.0.0.1:6454` (Universe 0) on the development computer.
Controls are unavailable in static builds.
[vLight](https://github.com/kryops/vlight) inspired the controls.

Preview and output use the same Ape Labs RGBW 16-bit fixture profile, with DMX
channel order red coarse/fine, blue coarse/fine, green coarse/fine and warm white
coarse/fine. The preview uses the encoder's dimming and 16-bit quantization,
then converts the resulting linear levels to sRGB for display. Warm white is an
approximation, not a measured LED/display calibration. This display conversion
does not change hardware values.

Four equal-width rings show red, green, blue and warm white intensity from
the outside in. Each coloured arc starts at twelve o’clock and grows clockwise
in proportion to its channel’s 16-bit level. Fine ticks mark tenths of a turn.
The remaining arc stays dark grey. The centre behind the DMX
start address shows the RGB mix or warm white and turns black when all
are off. The spot label (L1–L4 or R1–R4) sits underneath. Analysis and Art-Net
output occupy the rightmost 20% of the available width. At viewport widths
of 1100 pixels or less, they appear below the preview. The Track row shows
the title from the tempo source or the configured djay lead deck. A dash
indicates that the title is unavailable.
Spot colours show the software preview for the selected source. Use Protokol
or another Art-Net app to check transmitted channels. The shared sender status
shows the output mode, the configured automatic source and an active blackout.

For Pro DJ Link, the “Song-Energie” meter below the spots follows the tempo master's track
position. The green bar shows waveform energy smoothed over two seconds.
The white marker shows the highest waveform sample in the preceding 300 ms.
Both use the full waveform height as their reference. Live mixer levels in dB
cannot be inferred from this display. Pausing holds the value at the current
position. Missing waveform or position data leaves the meter empty.

For diagnostics, `/api/lighting-output` still provides the 16-bit channel
values and frame count. The browser receives sender updates via SSE at
`/api/lighting-output/events` at up to 30 Hz. Slow clients retain only the
latest pending snapshot. The browser reconnects automatically after a disconnect.

For `default` or unknown banks, phrases retain the established color pairs:
blue and green for intro/outro, yellow and red for chorus,
red and blue for breaks and green and blue for verses or unknown phrases. The phrase
determines the spatial distribution. A separate waveform energy
envelope smoothed over two seconds adjusts saturation and limits hue shifts to
±8 degrees and subtly modulates dynamic brightness. Before a known contiguous
phrase, brightness is reduced over the last four beats to 70%, then restored
at the next phrase. This is an
amplitude-based approximation, not frequency or musical harmony detection.
New color targets latch only on beat 1 and fade smoothly. Missing waveform or
position data uses neutral palette colors without inventing energy. Live and
replay share the same position-based calculation, reset on device/track changes.

The effective **lighting bank** owns the base palette. Mood controls speed;
phrases control staging and related accents within that color family. For
`mid · chorus · cool`, blue/violet replaces yellow/red, with all eight spots
alternating with groups and smooth fades. Calm phrases are less saturated; the
chorus adds stronger, related accents. These are ProDJ Beats
interpretations, not reproductions of original rekordbox lighting macros:

| Bank | Contribution alongside phrase, mood and energy |
| --- | --- |
| `default`, unknown or missing | Existing behavior unchanged |
| `cool` / `warm` | Blue/cyan/violet or amber/orange/gold, softer fades and pulses |
| `natural` | Green/mint/olive, reduced saturation, softer fades and pulses |
| `hot` / `vivid` | Red/orange/magenta or cyan/violet/magenta, retaining smooth fades |
| `subtle` | Pastel blue/lavender, reduced saturation, doubled step length, long fades, half pulse strength |
| `club-1` | Blue/indigo/violet, slightly more saturation, softer fades and reduced pulses |
| `club-2` | Violet/teal/magenta, doubled step length, softer fades and pulses |

Bank changes latch on beat 1, alongside mood and phrase. No bank speeds up the
existing profile; step lengths stay within 1–8 observed beats. Energy adds no more
than ±8 degrees around the bank palette. There are no random color changes,
additional strobe pulses or device-microphone analysis. The player card displays
the effective bank and its origin while any pending style change waits for beat 1. Live, replay,
preview and DMX share the same style calculation.

#### Persistent local lighting data

Missing rekordbox lighting assignments can be persisted locally in
`data/lighting.sqlite`. The cache preserves track/phrase assignments, macro data,
source provenance and SHA-256 hashes. Original databases open read-only. Private
database files stay out of Git; the schema, importer and synthetic regression
tests are part of the project.

```sh
npm run lighting:import -- /path/to/snapshot/user.db3 /path/to/snapshot/macro.db3
npm run bridge:build
npm run lighting:sync -- /path/to/snapshot/master.db /path/to/rekordbox/share
```

Library sync adds mappings using local library IDs, exact metadata and each
track’s analysis file. Encrypted snapshots require SQLCipher and
`REKORDBOX_DB_KEY`; keys stay out of the repository and logs. The offline indexer
starts no services. Identical snapshots are skipped and failed refreshes roll back atomically. The
same enrichment path serves live and replay. Lighting uses the cached bank only
when title, artist, exact duration and the complete phrase SHA-256 match exactly
one verified library identity. The player card labels “SQLite cache” and retains
the original player bank; unmatched tracks use “Player / ProDJ Link”. Style changes
still latch on beat 1. Runtime access opens only the cache read-only, without
importing or accessing original databases. Restart the shared dev process after
creating the cache for the first time. See [cache format and import](data/README.md).

The eight virtual RGBW-PAR spots complement the track display with:

- **Fanning:** mirrored light sequences travelling out and back.
- **Smooth fades:** colors and brightness blend between beat events; the musical
  phrase determines the color palette.
- **Beat pulses:** brightness pulses at the master tempo, with a stronger accent
  on beat 1.

The rig runs from L1 on the far left through L4 and R1 at the centre to R4
on the far right. The bank supplies the base and accent colours. Phrase,
bank, mood and palette energy changes take effect on beat one. Colours fade
over two beats independently of movement steps and keep their positions
across beat 16. Mood shapes speed and saturation. Available energy also
affects colour and brightness.

| Phrase | Colour distribution and movement |
| --- | --- |
| Intro / outro | Mirrored chase in the base colour. L2 and R3 use soft warm white (35% before dimming) as the chase passes. |
| Verse | Mirrored gradient with group exchanges. L3 and R2 use warm white scaled by song energy (20–50% before dimming). |
| Bridge | Gradient from L1 to R4 with the same warm white accents as the verse. |
| Break | Dimmed warm white across all eight spots. |
| Chorus / drop | Strong warm white accents move outwards on beats one and three, cycling through L4/R1, L3/R2, L2/R3 and L1/R4. The chorus alternates groups and the full rig. The drop lights all spots together. |
| Buildup | Mirrored gradient spreading from the centre outwards. |
| Other or missing phrase | Mirrored gradient. Movement cycles through chase, groups and the full rig every four bars. |

Each spot uses either RGB or warm white and fades briefly through black
when switching between them. Phrase transitions stagger these changes
from the centre outwards. When the inner ring shows warm white, all three
RGB channels for that spot are zero in the Art-Net frame.

The [lighting replay](http://localhost:4325/lighting/?source=replay)
shows a synthetic intro, verse, break and chorus. Reload to repeat the sequence.
The selected Art-Net source stays unchanged.

#### Adaptive effect speed

Adaptive speed uses effective BPM: with `mid` or unknown mood, one step per beat
in a chorus, every two beats in intro/outro and verse/bridge, and every four beats
in a break. Mood `low` doubles the step duration; `high` halves it (limited to 1–8
beats). These are design rules, not audio-level measurements. Mood matching is
case-insensitive. New mood/phrase profiles take effect on beat 1. Real beats still
trigger pulses while slower patterns retain their fades across multiple beats.
If beats stop arriving, the light fades out within two beat durations.

At 120 BPM, a beat lasts 500 ms: with mood `mid`, chorus steps take 500 ms,
verse steps 1,000 ms and break steps 2,000 ms. Pattern movement, fade duration
and pulse strength are controlled separately; calmer phrases receive longer
fades and weaker pulses. Live and replay calculate identical frames for the
same event time.

Live XDJ-XZ observation with mood `mid` confirmed slower verse movement and a
faster chorus; the verse → chorus profile change took effect on beat 1. Mood
`low`/`high` and unknown values are covered by regression tests, but were not
confirmed as changing device values during this live check.

Patterns transition with smooth fades. The interface shows the active pattern
alongside tempo and phrase.

Live and replay use the same effect calculation, including replay speed.
Actual beat events synchronise the effects. When beats stop arriving, the light
fades out without advancing the sequence on its own. Pause holds the effect;
master and track changes reset it until the next matching beat. A lost connection
turns the spots dark.

The shared lighting model uses normalized RGBW values (warm white) and a logical
dimmer with floating-point precision. The pure Ape Labs **8-channel/16-bit fixture profile** encodes eight
bytes in red coarse/fine, blue coarse/fine, green coarse/fine, warm white coarse/fine
order according to the [manufacturer mapping](https://apelabs.com/de/manual/maxi/dmx.html).
The logical and master dimmers scale all four colors before final quantization;
there is no separate dimmer channel. This is a tested data conversion with no patch
or device configuration. DMX mode and addresses will
be configured manually later; standalone settings, presets, groups and pairing
remain untouched.

### Local Art-Net monitoring with Protokol

A single monitor sender runs inside the existing Astro/Vite development process.
It reads the existing Java bridge at `ws://127.0.0.1:8787/events`, reusing the same
session and RGBW calculation as the preview. A 30-Hz output loop samples transitions;
only real master beats advance patterns. Browser tabs and `?source=replay` do not
drive this live monitor.

The destination is fixed to **127.0.0.1:6454**, Art-Net **Universe 0**. Enable ARTNET
in Hexler Protokol and select Universe 0. Fixtures L1–L4 start at **1, 9, 17, 25**;
R1–R4 start at **33, 41, 49, 57**, each using eight channels. Packets contain 512
channel values; channels 65–512 remain zero. Protokol displays individual 8-bit
bytes rather than automatically combining them into 16-bit colors. Waiting for sync and transport loss output
blackout. Missing beats fade the last pulse; pause holds the shared lighting state.
Orderly shutdown sends a final zero frame.

By default, the sender binds only loopback with an automatically assigned source port because
Protokol already occupies port 6454. It opens no additional HTTP/WebSocket server
and sends no LAN traffic or broadcasts. ArtPoll/discovery is outside this
monitoring mode. The optional Showtec
destination described above explicitly extends this loopback-only default.
Integration changes may require
restarting `npm run dev` in the existing VS Code terminal; never start a second copy.
Static build and preview do not start monitoring.

The ArtDmx adapter validates zero-based Port-Addresses (0–32767) and even payload
lengths of 2–512 bytes. Sequences run per Port-Address from 1 to 255 and wrap to 1.
Loopback UDP tests use short-lived local ports only. Successful sending confirms
local submission; verify reception separately in Protokol. Standalone settings
remain untouched.

The preview has **no hardware output**. Connecting physical DMX/Art-Net output to
the application, USB output and RB-DMX1 integration remain future work.

### Waveform reception diagnostics (experimental)

The Java bridge requests detailed waveforms using the existing beat-link
`WaveformFinder`. The shared development terminal prints `[waveform]` lines with
availability, segment count, track duration and current position mapping.
Diagnostics are also persisted in `apps/bridge/logs/events.jsonl` (type
`waveform`, log-only, not forwarded to the UI).
Waveform and playback position must match the same `{id, player, slot}` track
identity. Detail data has 150 segments per track second; missing or out-of-range
positions remain invalid. Logging is limited to three valid position examples
per loaded track, at least two seconds apart. For three-band waveforms, only
position mapping is checked; no single height value is reported yet.
Waveform reception and matching cached-position mapping have been confirmed on
an XDJ-XZ. The bridge additionally sends one `waveformData` v2 event per loaded
track, containing track identity, `sampleMs: 50` and heights from 0 to 31. This
uses cached track analysis, not a live audio stream.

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
Java changes take effect only after restarting `npm run dev`.

### Setup and start

Requirements: **Node.js 22.12 or newer**, **npm 9.6.5 or newer**, and **JDK 21 or
newer**. For live data, the computer must reach the hardware's ProDJ Link
network. A tablet must be able to access the computer running the application.

```bash
npm ci
npm run bridge:deps
npm run dev
```

`npm run bridge:deps` downloads the Java dependencies. `npm run dev` builds the
bridge and runs **the web app and Java bridge together in the foreground**.
Both logs stay in the same terminal; `Ctrl+C` stops both processes. `npm start`
is equivalent. Do not run a separate bridge alongside this command.

For experimental XDJ-XZ mixer On-Air reception, run the following in the VS Code terminal:

```sh
PRODJ_LINK_RECEIVER=typescript PRODJ_LINK_INTERFACE=en5 npm run dev
```

Set `en5` to the Ethernet interface connected to the XDJ-XZ. The pilot uses
free player ID 3 and publishes devices, mixer On-Air, deck status, beats, tempo
master and track data over `/events`. Position and track assets depend on the
available rekordbox analysis data. Reception requires neither a JDK nor BPF
access. Rekordbox lookups use a native SQLite module. Java remains the default
receiver pending the full hardware comparison.

In the shared terminal, the bridge prints position, mixer, master, on-air and
diagnostic updates on first receipt and when they change. Repeated idle updates
stay silent. Beats, warnings and errors remain visible. The WebSocket and
`apps/bridge/logs/events.jsonl` still receive every event, so the file continues
to grow while idle status updates arrive.

Vite receives djay OSC on `127.0.0.1:10000`, logs one line per beat and deck in
the same terminal and appends all decoded messages to `.local/djay-osc.ndjson`. See the
[OSC recordings](src/infrastructure/recordings/README.md#djay-pro-osc) for details.
The [OSC pilot](docs/djay-pro-osc/README.md#osc-pilot-in-prodj-beats) can feed both
the preview and Art-Net using a manually selected lead deck.

Open `http://localhost:4325/` or `http://<LAN-address>:4325/` on the LAN.
The landing page shows reception and readiness for Pro DJ Link and djay Pro
OSC independently. Open **Decks** (`/decks/`) or **Lighting** (`/lighting/`)
even while waiting for data. Each tab keeps its selection in the URL using
`?source=prodj-link`, `?source=djay-osc` or `?source=replay`. The original
`/?source=replay` link opens the deck demo. The Art-Net card and fixed header link
to **DMX Control** (`/dmx/`). Navigation keeps each tab's source selection.
The server configuration determines the automatic source for Art-Net output.
The standard views fit a 1920 × 1080 browser viewport without scrolling.
With extra content or a smaller window, scrolling stays inside the content
area and the header and footer remain visible.
For a custom hostname, check `allowedHosts` in `astro.config.mjs`.

**Art-Net on the landing page.** Source, configured destination and UDP transmission
are shown separately from discovered devices. With `ARTNET_LOCAL_ADDRESS` set,
the dev server sends [ArtPoll](https://art-net.org.uk/downloads/art-net.pdf) to
the corresponding IPv4 subnet every 30 seconds while the landing page is open,
even when hardware output is disabled. Discovery changes no routing, DMX values
or destinations. Each scan needs UDP 6454 for three seconds to receive legacy
broadcast replies. The page reports a conflict if another listener such as
Protokol owns the port.

Each scan replaces the device list. Port directions are relative to the device,
universes are zero-based and activity is reported by the port at scan time.
UDP transmission alone cannot confirm reception. Devices that do not reply
remain unknown.

The bridge is restricted to the local computer on port **8787**. The browser
connects through `/events`, which the development server proxies to the bridge
over WebSocket. A static web build alone cannot provide live data: deployment
also requires the running bridge and a corresponding WebSocket proxy.

Java changes require restarting `npm run dev`; web UI changes use HMR during
development. Multiple network adapters on the same subnet can affect adapter
selection and reception. The bridge logs its selected address and player number.

### Development and verification

```bash
npm test
npm run check
npm run bridge:test
npm run fixture:replay
npm run build
```

Tests cover event validation, state transitions, shared live/replay handling and
the Java bridge. Anonymized hardware recordings and their provenance are documented
in [recordings](src/infrastructure/recordings/README.md). Diagnostics describe
observed reception since connection/device return, not guaranteed freshness.
Passing fixtures do not replace hardware verification.
See [AGENTS.md](AGENTS.md) and
[.github/copilot-instructions.md](.github/copilot-instructions.md) for project rules.

## Architektur / Architecture

```text
ProDJ Link → Java / beat-link → WebSocket events v2
                                     ↓
Fixture replay → shared parser and session → Astro / Preact UI
```

| Bereich / Area | Aufgabe / Responsibility |
| --- | --- |
| `apps/bridge/` | Java-Adapter und WebSocket-Ereignisse / Java adapter and WebSocket events |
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

## Besonderer Dank / Special Thanks

Dieses Projekt profitiert von offenen Bibliotheken, öffentlich dokumentierten
Protokollen und dem Austausch in der DJ- und Entwicklergemeinschaft.
Vielen Dank an die Menschen und Projekte, die diese Arbeit ermöglichen und inspirieren.

This project benefits from open libraries, publicly documented protocols and
knowledge shared by the DJ and developer communities. Thank you to the people
and projects that make this work possible and inspire its development.

- [Deep Symmetry / beat-link](https://github.com/Deep-Symmetry/beat-link) –
  die Java-Bibliothek unserer Bridge / the Java library powering our bridge.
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
