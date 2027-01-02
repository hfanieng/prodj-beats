# ProDJ Beats · Benutzerhandbuch / User manual

[ProDJ Beats](../../README.md) · [Deutsch](#deutsch) · [English](#english)

| Deutsch | English |
| --- | --- |
| [Einrichtung und Start](#einrichtung-und-start) | [Setup and start](#setup-and-start) |
| [Connections und Decks](#connections-und-decks) | [Connections and decks](#connections-and-decks) |
| [OSC-Aufnahme](#osc-aufnahme) | [OSC capture](#osc-capture) |
| [Library, Lyrics und Artwork](#library-bedienen) | [Library, Lyrics and Artwork](#library-browsing) |
| [Fixtures und Rigs](#fixtures-und-rigs) | [Fixtures and rigs](#fixtures-and-rigs) |
| [Lighting und DMX](#lighting-vorschau) | [Lighting and DMX](#lighting-preview) |
| [Protokol](#lokales-art-net-monitoring-mit-protokol) | [Protokol](#local-art-net-monitoring-with-protokol) |

## Deutsch

### Einrichtung und Start

Voraussetzungen sind **Node.js ab 22.23.4** und **npm ab 9.6.5**. Für Live-Daten
muss der Rechner das Pro-DJ-Link-Netzwerk des XDJ-XZ erreichen. Ein Tablet
benötigt Zugriff auf den Rechner, der die Anwendung ausführt.

```sh
npm ci
npm run dev
```

`npm run dev` startet Web-App und TypeScript-Empfänger gemeinsam im
Vordergrund. `Ctrl+C` beendet beide Prozesse. `npm start` ist gleichwertig.

Für djay Pro mit gleichzeitig geöffnetem rekordbox starte stattdessen
`npm run dev -- --osc-only`. Die Web-App nutzt für diesen Start djay OSC als
Standardquelle. Der Pro-DJ-Link-Empfänger bleibt aus und UDP 50000–50002
bleiben für rekordbox verfügbar. OSC benötigt weiterhin UDP 10000.
Mit `Ctrl+C` beendest du die Web-App. Für den XDJ-XZ starte wieder
`npm run dev`, sobald die Pro-DJ-Link-Ports frei sind.

Öffne `http://localhost:4325/` oder im LAN `http://<LAN-Adresse>:4325/`.
Für mDNS muss der lokale Hostname in `server.allowedHosts` in `astro.config.mjs`
freigegeben sein. Die Adresse lautet dann `http://<Hostname>.local:4325/`.

### Connections und Decks

Erkannte Pro-DJ-Link-Geräte, OSC-Decks und Art-Net-Geräte erscheinen im
VS-Code-Terminal. Für die automatische Anmeldung trägst du die Geräte-MAC von
Player 1 in der lokalen, von Git ignorierten `.env.local` ein, zum Beispiel
`PRODJ_LINK_XDJ_MAC=02:AB:CD:00:00:01`. Die Shell hat Vorrang. Sobald die
XDJ-XZ-IDs 1, 2 und 33 dieselbe IP melden und die MAC von Player 1 passt,
meldet sich der Empfänger als Player 5 an. Das funktioniert ohne Browser
und nach einem IP-Wechsel beim nächsten Start. Eine andere Geräteauswahl
in **Connections** kann diese Vorgabe nicht überschreiben. Ohne Geräte-MAC
oder vorgegebenen Adapter wählst du den XDJ-XZ in **Connections** manuell.
Die lokale Adapteradresse `PRODJ_LINK_MAC` ist davon unabhängig.

Vite empfängt OSC auf UDP-Port 10000. Nutze `127.0.0.1` für djay Pro auf
demselben Mac und die in **Connections** angezeigte LAN-Adresse für Geräte
im selben Subnetz. Eingehende OSC-Absender erscheinen mit ihrer IP im
Terminal und in **Connections**. Für Decks und Lighting wird jeweils ein
djay-Pro-Absender ausgewertet.

Die Startseite zeigt Teaser zu **Decks**, **Lighting** und **DMX Control**.
Die Arbeitsansichten öffnest du über den Header. In Decks findest du
Empfangsstatus und verfügbare Player rechts im Footer. Der Lighting-Footer zeigt
Interpret und Titel mittig und den Art-Net-Ausgabestatus rechts. Im Header öffnet
**Connections** (`/connections/`) die gemeinsame Übersicht der erkannten
Pro-DJ-Link-Geräte, OSC-Decks und Art-Net-Geräte inklusive Status.

In Connections weist du die Quelle über die Checkboxen **Decks** und
**Lighting** getrennt zu. Replay steht in der Pro-DJ-Link-Karte unter Demo.
Ein erkanntes OSC-Deck kann dort die automatische Taktwahl übersteuern. Die
Zuweisungen bleiben pro Tab in der URL erhalten. Bestehende `?source=`-Links
funktionieren weiter. `/?source=replay` öffnet die Deck-Demo. Die serverseitige
Konfiguration bestimmt unabhängig davon die Quelle für die Art-Net-Ausgabe.

Der [OSC-Pilot](../djay-pro-osc/README.md#osc-pilot-in-prodj-beats) kann dieselbe
Quelle mit automatischer Taktwahl oder mit einem manuell gewählten Führungsdeck
für Vorschau und Art-Net nutzen. In der Automatik können Deck 1 und 2
bei einem erkannten Crossfade Farben und Traversen überblenden und die
Taktführung auf Beat 1 des eingehenden Decks übergeben.
Während dieser Übergänge gewichten gemeldete Kanal-Fader die Lichtanteile
beider Decks. Auch bei unbekannter Phrase lässt sich so die Helligkeit
dämpfen. Ohne Kanal-Fader-Daten bleibt der bisherige Crossfade erhalten.

**Connections → DMX-Ausgabe** listet die per ArtPollReply gemeldeten
Ausgangsuniversen je IP-Adresse in numerischer Reihenfolge. Gespiegelte
Ausgänge mit identischem Universum erscheinen als ein Ziel. Die Vorauswahl
lässt die laufende Ausgabe aktiv. Die Paketzeile zeigt je Gerät Uhrzeit,
Richtung und Typ des letzten beobachteten Pakets. Bei BLE zählt nur der
Datenverkehr über Ape Lights. Ein Versand bestätigt keinen Empfang am Ziel.

### OSC-Aufnahme

Öffne den Tab **OSC** neben **Connections** und wähle in der Listenfußzeile
**⏺ Aufnahme starten** vor dem Abspielen in djay Pro. Die Seite zeigt je Deck den Empfang und die
gespeicherten Beats, Abschnitte und Positionen. Unter den Decks stehen die
letzten Durchläufe der Aufnahme mit ihrer Track-Abdeckung.
Fehlende Angaben zu Interpret und Album erscheinen mit dem Zusatz
**Library**, wenn die OSC-Historie sie eindeutig zuordnen kann.
**⏸ Aufnahme stoppen** in der Listenfußzeile beendet die kompakte Erfassung.
Decks und Lighting empfangen OSC weiter. Der Seitenfooter zeigt den Absender
und das letzte empfangene Paket. Den OSC-Absender wählst du in **Connections**.
Bei ausgeschalteter Aufnahme zeigt die Vorschau unter den Decks bis zu 20
Live-Ereignisse mit dem SQLite-Ziel `track_events`. Diese Vorschau bleibt im
Arbeitsspeicher. Die bisherige OSC-Historie läuft separat weiter.

### Library bedienen

Der optionale [Stammdatenimport](../../data/README.md#librarysqlite) erstellt eine
private Musikbibliothek außerhalb des Projekts. Anschließend ergänzt
`npm run library:analysis` Beatgrids und Phrasen. Danach übernimmt
`npm run library:media` Waveforms, Drei-Band-Daten und Cover.
Die bestehende Bibliothek lässt sich mit `npm run library:sync` aktualisieren
und mit `npm run library:check` prüfen. `npm run library:lighting` verknüpft
bestätigte Lighting-Banken. [Live und Replay](../../data/README.md#live-und-replay)
ergänzen fehlende Trackdaten aus der privaten Bibliothek bei eindeutigen Treffern.

**Library** (`/library/`) zeigt zwischen Decks und Lyrics aktive Tracks des
lokalen SQLite-Imports (`.local/library.sqlite` oder `PRODJ_LIBRARY_PATH`).
Titel, Interpret, Album und Tonart lassen sich über den gesamten Bestand
filtern. Der Albumfilter sortiert standardmäßig nach Disc- und Tracknummer
aus rekordbox. Zeigen mehrere Einträge an derselben Albumposition auf dieselbe
Audiodatei, erscheint dort der zuletzt importierte Eintrag. Die Liste zeigt
Metadaten einschließlich Titelnummer, Genre und farbiger Tonart sowie vorhandene Analysedaten.
**RB** enthält die ursprüngliche rekordbox-Track-ID, **LRCLIB** die gespeicherte LRCLIB-ID.
Der Dev-Server liest den Import schreibgeschützt.
Fehlen einem Track mit gespeicherter LRCLIB-ID die synchronisierten Zeilen,
startet das Aktualisieren-Symbol in **Aktionen** denselben Einzelimport wie
`npm run lyrics:id:syncedLyrics`. Bei Erfolg erscheint das Lyrics-Symbol.
Für verknüpfte Tracks erkennt die Library auch bereits lokal importierte
LRCLIB-Zeilen bei abweichender Zeichensetzung in Titel und Album und bis zu
zwei Sekunden Laufzeitdifferenz. Interpret und Veröffentlichung müssen passen.
Der manuelle Abruf protokolliert die LRCLIB-JSON-Antwort im lokalen
Vite-Terminal. Darunter erscheint das Feld `syncedLyrics` als LRC-Block
mit einer Zeitmarke und ihrem Text pro Zeile.
In der Spalte **Aktionen** öffnet das Untertitel-Symbol **Lyrics**, wenn synchronisierte
Zeilen im lokalen SQLite-Bestand oder als passende LRC-Datei vorhanden sind.
Das Scheinwerfer-Symbol **Lighting** öffnet die zum Track importierten rekordbox-Analysedaten,
einschließlich einer eindeutig verknüpften Lighting-Bank, sofern vorhanden.

In **Library**, **Fixtures** und **Rigs** kannst du Datenspalten an der Kante des
Spaltenkopfs ziehen oder die Breite am fokussierten Griff mit den Pfeiltasten ändern.

### Lyrics bedienen

Für die lokale LRC-Prüfung liest `npm run lyrics:check` UTF-8-Dateien mit
der Endung `.lrc` direkt aus `.local/lyrics`. Mit `PRODJ_LRC_DIR` in
`.env.local` lässt sich ein anderer Ordner wählen. Die Prüfung zählt Dateien
und Zeitmarken und gleicht Titel, Interpret, Album und Dauer mit den aktiven
Tracks im bestehenden lokalen rekordbox-Import ab (`.local/library.sqlite`
oder `PRODJ_LIBRARY_PATH`). Sie gibt nur Summen aus.
`/lyrics/` ordnet dem aktuellen OSC-Deck
eine lokale LRC-Datei anhand von `[ti:…]` und `[ar:…]` zu. Wenn beide Seiten
Album oder Dauer kennen, werden abweichende Alben und Dauerunterschiede von
mehr als einer Sekunde ausgeschlossen. In LRC stehen diese Angaben in
`[al:…]` und `[length:MM:SS]`. Bei mehreren Treffern bleibt die Zuordnung offen.
Fehlt der Interpret aus OSC, kann ihn die Lyrics-Ansicht aus dem lokalen
rekordbox-Import ergänzen. Alle aktiven Einträge mit demselben Titel und einer
Dauer innerhalb von ±1 Sekunde müssen denselben Interpreten nennen. Die
Ergänzung gilt nur für Lyrics.
Mit `npm run lyrics:import-sylt -- /pfad/zur/datei.mp3` oder
`npm run lyrics:import-lrc -- /pfad/zur/datei.lrc` lassen sich Zeitmarken
für einen eindeutig zugeordneten rekordbox-Track in `.local/lyrics.sqlite`
übernehmen. Ein erneuter Import derselben Fassung ersetzt ihren Eintrag.
Der SQLite-Treffer hat Vorrang und wird als `SQLite · SYLT` oder
`SQLite · LRC` angezeigt. Für diesen Treffer benötigt `/lyrics/` zur
Laufzeit keine Quelldatei.
Für die Trackvorbereitung kann `npm run lyrics:id:syncedLyrics -- 3396226`
die `syncedLyrics` einer bestimmten LRCLIB-ID über
`https://lrclib.net/api/get/{id}` in `.local/lyrics.sqlite` übernehmen.
Beim Abruf über eine verknüpfte LRCLIB-ID in der Library dienen die
Trackdaten des Anbieters zur Prüfung. Zusätze wie „CD 1“ oder „(Special
Edition)“ können bei sonst passender Veröffentlichung abweichen. Beim
Import per verknüpfter ID dürfen Angaben zu Mitwirkenden oder Remaster-Zusätze
fehlen, wenn Hauptinterpret, Titel, Veröffentlichung und Dauer passen. Nach
erfolgreicher Prüfung werden die Zeitmarken unter den Library-Trackdaten
gespeichert.
Ohne ID-Argument nutzt derselbe Befehl weiterhin die bestehende
Bibliotheks-basierte Suche über `https://lrclib.net/api/search?q=...`.
Der Import setzt einen `User-Agent`-Header (`ProDJ Beats Lyrics/0.1 ...`
als Standard). Bei Bedarf kann `PRODJ_LRCLIB_USER_AGENT` in `.env.local`
gesetzt werden.
Für fehlende Library-IDs zeigt `npm run library:lrclib:backfill -- --limit 20`
einen Dry-Run für bis zu 20 aktive Tracks. Der Metadatenabgleich prüft Titel,
Interpret und Album. Die exakte Library-Laufzeit hat Vorrang. Gibt es
keinen exakten Treffer, gilt ±1 Sekunde. Mit `--write` speichert der Befehl
eindeutige IDs. Er ruft keine Lyrics ab.

Ohne passende LRC-Datei liest `/lyrics/` SYLT aus einer MP3 im selben Ordner
oder aus der eindeutig zugeordneten lokalen rekordbox-Datei. Unterstützt sind
ID3v2.3 und ID3v2.4 mit Millisekunden-Zeitmarken. Die Anzeige nennt dann
`MP3 · SYLT` als Quelle. Zum Test einer getaggten Kopie diese im Lyrics-Ordner
ablegen und eine passende LRC-Datei vorübergehend außerhalb des Ordners halten.
Bei einem eindeutigen Treffer zeigt `/lyrics/` die Zeile zur gemeldeten
OSC-Wiedergabeposition. Leere zeitmarkierte Zeilen lassen die Anzeige frei.
Bei einem eindeutigen Library-Treffer mit LRCLIB-Verknüpfung verwenden
`/lyrics/` und `/artwork/` auch lokal gespeicherte Zeilen, die zur
Library-Fassung statt zu den direkt gemeldeten OSC-Metadaten passen.

### Artwork bedienen

Der Tab **Artwork** direkt nach **Lyrics** öffnet die Seite `/artwork/`.
Über dem Cover des aktiven djay-Pro-OSC-Tracks stehen Interpret, Titel und
Album aus der lokalen Library. Darunter zeigt die Seite die passenden
lokalen Lyrics zur OSC-Wiedergabeposition. Für vorgeladene djay-Decks bereitet
der Server Cover und lokale Lyrics bereits vor, sobald die benötigten
OSC-Trackdaten vorliegen, und liefert sie über denselben Ereignisstrom.
Beim Wechsel zeigt die Seite das führende Deck.
Mehrzeilige Cues und Zeilen mit derselben Zeitmarke
erscheinen gemeinsam. Bei fehlender Zuordnung oder einem leeren Cue bleibt
der Bereich frei. Die Zuordnung vergleicht Titel, Dauer und vorhandene Angaben
zu Interpret und Album. Bei fehlendem oder mehrdeutigem Cover bleibt ein
Platzhalter sichtbar. Verfügbare OSC-Trackdaten dienen dann als Textanzeige,
wenn die Library keinen Treffer liefert.

### Fixtures und Rigs

Unter **Fixtures** (`/fixtures/`) verwaltest du den Katalog. Unter **Rigs**
(`/rigs/`) planst du den Lichtaufbau.
Im Katalog kannst du Fixtures mit Namen und Geräteprofil anlegen, bearbeiten
und entfernen. Änderungen speichert der Dev-Server lokal und lädt sie beim
nächsten Aufruf. Der Katalog übernimmt beim ersten Laden die vorhandenen
Fixtures aus dem Rig. Entferne eine Platzierung aus dem gespeicherten und aktiven
Rig, bevor du das Fixture aus dem Katalog löschst. Der Papierkorb bietet bei
einem platzierten Fixture an, seine Zuordnung direkt im gespeicherten Entwurf zu
lösen. Die Übernahme für DMX erfolgt weiterhin ausdrücklich in **Rigs**.
Auf breiten Desktop-Ansichten zeigt die Fixture-Liste kompakte Zeilen
und die Aktionen in der ersten Spalte. Über **Bearbeiten** kannst du Namen und
DMX-Startadresse direkt in der Zeile ändern. Beim Anlegen und bei freien
Fixtures ist die Adresse optional und wird bei der späteren Zuordnung verwendet. Bei platzierten
Fixtures änderst du die Adresse im Rig-Entwurf. Für die Ausgabe wird sie erst
wirksam, wenn du den Patch in **Rigs** für DMX übernimmst.
Vor der DMX-Startadresse steht **Universum**. Beim Anlegen oder Bearbeiten
kannst du für jedes Fixture **0**, **1** oder **–** (keine Zuordnung) wählen.
Bei platzierten Fixtures wird die Art-Net-Zuordnung im Rig-Entwurf gespeichert.
Sie wird nach der ausdrücklichen DMX-Übernahme wirksam. Die Ausgabe ordnet
Fixtures ihren Universen zu. Fixtures ohne Universum folgen dem ersten Ziel.
Für den **PURElight MUVY SpotOne** bietet der Katalog getrennte Profile für
**11CH** und **12CH**. Wähle das Profil anhand des Modus im Gerätemenü **CHND**.
SpotOne-Fixtures lassen sich im Rig-Entwurf platzieren. Die App prüft die
Adressbereiche anhand des gewählten Profils. Für die Live-Ausgabe im 11-Kanal-Modus
benötigt jeder Spot ein explizites Art-Net-Universum und eine am montierten Gerät
geprüfte feste Ausrichtung. Mit kalibrierten Zielen kann die Lichtautomatik
Pan- und Tilt-Fahrten auslösen.
[Gerätedokumentation und DMX-Belegung](../purelights/muvy-spotone/README.md)
Die Spalte **Venue** ist ein Platzhalter. Wähle zuerst **Truss**, dann eine
der in **Rigs** definierten **Positionen** dieser Traverse. Die Zuordnung wird
mit der Positionswahl gespeichert. „–“ löst eine bestehende Zuordnung aus dem
Entwurf. Neue Platzierungen benötigen eine DMX-Startadresse. Für die Ausgabe
übernimmst du den Entwurf in **Rigs**. Die Listenfilter suchen nach Name,
Geräteprofil, DMX-Startadresse, Truss und Position. Über dieselben Spaltenköpfe
sortierst du auf- oder absteigend.
In der Tabellenfußzeile stehen **Fixture hinzufügen** und die Markdown-Kopieraktion.
Sie kopiert die sichtbaren Fixtures in der aktuellen Sortierung ohne Aktionsspalte.
Auf breiten Desktop-Ansichten nutzt **Rigs** die volle Breite des Inhaltsbereichs.
Die Fixture-Listen für Links und Rechts stehen dort nebeneinander, bei Tablet-Breite untereinander.
Klicke auf den Namen einer Traverse, um ihre Einstellungen und Fixture-Liste
ein- oder auszuklappen.
Lege unter **Rigs** zuerst die Traversen und ihre Lichtpositionen an und speichere
den Entwurf. Ziehe ein Fixture am Ziehgriff auf eine Zielzeile. Alternativ
wählst du den Ziehgriff per Klick oder Tastatur und dann **Hier ablegen**.
Ein abgelegtes Fixture behält seine DMX-Startadresse. Bei belegten
Standardpositionen tauschen zwei platzierte Fixtures ihre Positionen.
Mehrere Fixtures an einer eigenen Position lassen sich umsortieren.
Speichere die Änderungen über **Entwurf speichern**. Über die Spalten
**Truss** und **Position** in **Fixtures** kannst du Zuordnungen auch ändern oder lösen.
Eigene Positionsnamen wie „Mitte“ können auf mehreren Traversen vorkommen.
Beim Anlegen einer Lichtposition genügt ihr Name. Rigs verwendet automatisch
das Signal der ersten eigenen Position dieser Traverse oder ein Standardsignal.
**Rigs** zeigt die gespeicherten Zuordnungen zur Kontrolle und übernimmt den
Patch erst über **Für DMX übernehmen**.

### Lighting-Vorschau

Lighting zeigt rechts im Footer IP-Adresse, Universum und Senderstatus
des in **Connections** gewählten Art-Net-Ziels.
Bei Moving Heads zeigen die Vorschauen im jeweiligen Tower den Lichtkegel
und seine Richtung. Pan wird horizontal, Tilt vertikal dargestellt.
Zielpunkt und Achsenmarkierungen bleiben auch bei geschlossenem Dimmer
sichtbar. Unter der Grafik stehen Farbe, Dimmerwert, aktiver Gobo-DMX-Wert
und die beiden Achsenwerte.

![Adaptive Lighting-Vorschau mit acht RGBW-Spots / Adaptive lighting preview with eight RGBW spots](../images/prodj-beats-lighting-preview.jpg)

*Früherer Entwicklungsstand: Gruppenwechsel in einer Verse-Phrase bei 126,13 BPM.
Mood und Phrase steuern die Effektgeschwindigkeit; neue Profile greifen auf
Beat 1. Der Screenshot zeigt die acht virtuellen Spots ohne lokale Geräteadressen.
Die Browseransicht ist eine Vorschau ohne eigene Hardware-Ausgabe.*

#### Physische Art-Net-Ausgabe

ProDJ Beats aktiviert **DMX Control** beim Start für die zuletzt gewählten
Art-Net-Ausgänge. Schalte **DMX Control** in **Connections** aus, damit die
Ausgabe auch nach einem Neustart ausgeschaltet bleibt. Ohne gespeicherte Auswahl
gilt der in `.env.local` konfigurierte Showtec NET-2 (Universum 1), sofern
`ARTNET_SHOWTEC_ENABLED` dort nicht auf `false` steht. Ohne bekanntes Ziel
wartet die App auf eine Auswahl. In **Connections** kannst du ein zweites Ziel
mit einem anderen Ausgangsuniversum wählen. Empfangsports stehen im Geräteinventar.
Der Sender verwendet Unicast auf UDP 6454. Das erste Ziel und der lokale
Protokol-Monitor erhalten den jeweils primären Frame. Das zweite Ziel erhält
einen eigenen Frame mit den Fixtures seines Universums.

Bei „Ausgabe deaktiviert“, beim Wechsel des Ziels und beim regulären Beenden
sendet die Anwendung einen Null-Frame zum bisherigen Ziel. Bei einem
Netzwerkausfall oder abrupten Prozessabbruch ist der Empfang eines Blackouts
nicht garantiert. Die GUI meldet den UDP-Sendestatus. Die Art-Net-Gerätesuche
bleibt auch bei deaktiviertem Sender verfügbar.
Bei einem nicht erreichbaren Art-Net-Ziel zeigt **Connections** den
Netzwerkfehler an. Der Sender stoppt die Hardwareausgabe, bis du sie erneut
ausdrücklich aktivierst.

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
aufgehobenem Blackout und dunklen manuellen Spots. In **Connections**
wählst du das Art-Net-Ziel und unter **Monitoring** Protokol oder eine
andere Art-Net-App. Diese empfängt die DMX-Kanalwerte auf dem
Dev-Rechner unter `127.0.0.1:6454` (Universe 0). Die Regler stehen im statischen
Build nicht zur Verfügung. [vLight](https://github.com/kryops/vlight) diente als
Bedienvorbild.

Vorschau und Ausgabe verwenden dasselbe Ape-Labs-RGBW-16-Bit-Profil mit der
DMX-Reihenfolge Rot grob/fein, Grün grob/fein, Blau grob/fein, Warmweiß grob/fein.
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
Unter jeder Kennung L1–L4 oder R1–R4 zeigen ein schmaler 10°-Lichtkegel
und ein Lichtfleck am Boden die gemischte Farbe und Helligkeit des ApeCoin.
Im Standard-Rig bilden diese acht Spots die Fronttruss. Die Backtruss hat vier
mittig angeordnete Spots an den DMX-Startadressen 65, 73, 81 und 89.
**Lighting** zeigt die Traversen mit den belegten Lichtpositionen aus dem
gespeicherten Entwurf und dem aktiven Patch. Die Fixtures erscheinen mit
Katalognamen und DMX-Startadresse. Abweichungen werden
als Entwurf oder als nur noch im aktiven Patch gekennzeichnet.
Gesendete DMX-Werte erscheinen an den zugehörigen aktiven Fixtures.
In der Automatik entscheidet Beat 1 jedes Takts anhand der über zwei Sekunden
geglätteten Waveform-Energie. Ab fünf Prozentpunkten über dem Songmittel
spielt nur die Front Truss, ab fünf Punkten darunter nur die Backtruss.
Dazwischen bleibt die bisherige Solo-Traverse aktiv. Im Drop spielen unabhängig
von dieser Auswahl beide Traversen. Der Wechsel dauert einen Beat.
Ohne gültige Waveform oder Position führt die Front. Im Break, Pre-Chorus
und Build-up übernimmt dann die Backtruss mit 20 % Restlicht vorne,
im Chorus und Drop spielen beide. B1–B4 nutzen ein eigenes Lauflicht mit Grund- und Akzentfarbe
und leuchten im Break gedimmt in Warmweiß. In **DMX Control** sind RGBW
und Helligkeit je Backtruss-Spot separat einstellbar.
Die Automatik verwendet die ersten beiden zusätzlichen Traversen mit RGBW-Fixtures
in Rig-Reihenfolge als Midtruss und Backtruss 2. Die Midtruss wechselt zwischen
innerem und äußerem Paar, Backtruss 2 läuft rückwärts. Je vier Fixtures in
Rig-Reihenfolge wiederholen das Muster. Im Wash bleiben beide Gruppen ruhig.
Die manuelle Signalzuordnung bleibt erhalten. Moving Heads zählen bei der
Zuordnung nicht mit. Bei konfiguriertem Tilt-Ziel bleibt der Dimmer in der
Startposition geschlossen. Während der gemeinsamen Pan- oder Tilt-Fahrt wechseln Farbe und Gobo
alle vier Sekunden.
Strophen und Grooves lösen ab dem zweiten erkannten Taktanfang Fahrten aus,
Pre-Chorus und Aufbau bereits ab dem ersten. In langen Abschnitten sind
nach vier Takten Pause weitere Fahrten möglich. Die Standardpalette wechselt
auf Beat 1 im Vier-Takt-Rhythmus zwischen Grundpalette, Rot/Gelb,
Grundpalette und Grün/Blau. Bei bekannter Track-Beatposition zählt der Track,
sonst zählen die empfangenen Beats. Gewählte Farbbänke behalten ihre Palette.
Breaks bleiben warmweiß.
Während der [Fahrten](../purelights/muvy-spotone/README.md#zusammenspiel-mit-den-traversen)
laufen die Traversen mit 15 % ihrer jeweiligen Helligkeit weiter.
Die Übergänge dauern jeweils eine Sekunde. Pan setzt ein bestätigtes Ziel
für jeden beteiligten Kopf voraus.

Mittig im Footer steht der Track der aktuellen Tempoquelle im Format
`Interpret | Titel`. Fehlt der
Interpret, steht dort der Titel allein. Fehlt der Titel, erscheint ein Gedankenstrich.

**Art-Net · gesendet** zeigt für alle zwölf ApeCoins den letzten erfolgreich
per UDP übergebenen Frame (DMX 1–96). Die Live-Ansicht übernimmt die vier
16-Bit-Werte pro Spot anhand von ID und Startadresse direkt aus `lastFrame`.
Masterdimmer, manuelle Werte und Blackout sind darin bereits berücksichtigt.
Auch nach einem Reload startet die Anzeige mit dem aktuellen Senderstand.
Die Werte bestätigen weder den Empfang am Node noch die Lichtfarbe vor Ort.

Bei einem Verbindungsfehler, einem abweichenden Patch oder einer Sekunde ohne
neuen Frame erlischt die Vorschau mit einem Statushinweis. Das sendet keinen
Blackout. Bei deaktivierter Hardware erscheint **Lokale Vorschau**.
**Replay** verwendet immer die lokale Demo. Track und Song-Energie folgen
der im Tab gewählten Quelle.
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

**Harmonic Lighting** verwendet bei fehlender, unbekannter oder `default`-Bank
die Camelot-Tonart. Jede Nummer entspricht einem Schritt von 30° im Farbkreis.
1 steht für Rot, 5 für Grün und 9 für Blau. Moll (A) ist stärker gesättigt
als das zugehörige Dur (B). djay Pro liefert bevorzugt die Wiedergabetonart,
ersatzweise die Tracktonart. Bei Pro DJ Link zählt die Tonart vom Player
oder aus der zugeordneten Bibliothek. Das Führungsdeck übernimmt Änderungen
auf Beat 1 und blendet über zwei Beats. Der Crossfade mischt beide Farbwelten.

Ohne passende Bank und Tonart gelten die bisherigen Farbpaare.
Intro/Outro Blau und Grün, Refrain Gelb und Rot, Break Rot und Blau sowie
Strophe beziehungsweise unbekannte Phrase Grün und Blau. Die Phrase bestimmt die räumliche Verteilung.
Eine separate, über zwei Sekunden geglättete Waveform-Energie steuert Sättigung
und eine auf ±8 Grad begrenzte Farbtonverschiebung; sie moduliert zudem die
dynamische Helligkeit dezent. Live und Replay nutzen dieselbe Berechnung.

**Vorausschauende Phrasensteuerung** nutzt die letzten vier Beats vor einer
eindeutigen, direkt anschließenden rekordbox-Phrase. Bei einem Wechsel des
Phrasentyps sinkt die Helligkeit stufenweise auf 70 %. Vor einem Aufbau
verläuft sie über 100 %, 85 %, 90 % und 100 %. Die auf der Eins vorbereitete
Farbpalette fließt während der letzten drei Beats mit bis zu 30 % ein.
RGB und Warmweiß wechseln dabei nie vorzeitig. Lücken, mehrdeutige Grenzen
und unbekannte Phrasentypen lösen keine Vorbereitung aus.

djay Pro kündigt den nächsten Abschnitt ohne Startzeit an. Die Ankündigung
bereitet die Überblendung vor. Sichtbar wird sie erst bei passender Bestätigung
auf der Eins. Die Farbüberblendung dauert bei Chorus und Drop einen Beat,
bei einem Aufbau anderthalb und bei Break und Outro drei Beats. Sonst gelten
die üblichen zwei Beats. Muster und Traversen folgen dem aktuellen Abschnitt.

Die effektive **Lighting-Bank** bestimmt die Grundpalette. Mood steuert die
Geschwindigkeit, Phrase die Inszenierung und Akzente innerhalb dieser Farbwelt.
Beispiel `mid · chorus · cool`: Blau/Violett statt Gelb/Rot, auf den Beats
abwechselnd alle acht Spots und Gruppenwechsel, mit weichen Übergängen. Ruhige
Phrasen werden entsättigt; der Chorus erhält stärkere, weiterhin verwandte Akzente.
Diese ProDJ-Beats-Zuordnungen bilden keine originalen rekordbox-Makros nach:

| Bank | Ergänzung zu Phrase, Mood und Energie |
| --- | --- |
| `default`, unbekannt oder fehlend | Grundpalette aus Camelot-Tonart oder Phrasenfarben, im Wechsel mit Rot/Gelb und Grün/Blau |
| `cool` / `warm` | Blau/Cyan/Violett beziehungsweise Amber/Orange/Gold, weiche Übergänge und zurückhaltendere Pulse |
| `natural` | Grün/Mint/Oliv, reduzierte Sättigung, weichere Übergänge und Pulse |
| `hot` / `vivid` | Rot/Orange/Magenta beziehungsweise Cyan/Violett/Magenta, weiche Übergänge |
| `subtle` | Pastellblau/Lavendel, reduzierte Sättigung, doppelte Schrittlänge, lange Überblendungen, halbe Pulsstärke |
| `club-1` | Blau/Indigo/Violett, etwas satter, weichere Übergänge und gedämpfte Pulse |
| `club-2` | Violett/Türkis/Magenta, doppelte Schrittlänge, weichere Übergänge und Pulse |

Bankänderungen werden wie Mood und Phrase erst auf Beat 1 übernommen. Keine Bank
beschleunigt die Schritte gegenüber dem bestehenden Profil; Schrittlängen bleiben
auf 1–8 echte Beats begrenzt. Die Energieverschiebung der Grundpalette
bleibt auf ±8 Grad begrenzt. Es gibt keine zufälligen Farbwechsel,
zusätzlichen Strobo-Impulse oder Auswertung eines Gerätemikrofons. Der Mixer zeigt Beat, Phrase, Phrasenfortschritt,
Mood und Bank samt Herkunft für den aktuellen Tempo-Master. Ein noch ausstehender Stilwechsel wartet
auf Beat 1. Live, Replay, Vorschau und DMX verwenden denselben Stilfluss.

#### Lichtmuster und Farben

Die acht RGBW-PAR-Spots an der Front Truss ergänzen die Track-Anzeige um:

- **Fanning:** gespiegelte Lichtfolgen mit Hin- und Rücklauf.
- **Weiche Überblendungen:** Farben und Helligkeiten wechseln fließend zwischen
  den Beat-Ereignissen; die musikalische Phrase bestimmt die Farbpalette.
- **Beat-Pulse:** Helligkeitsimpulse im Mastertempo: Beat 1 ist betont, Beat 3 je nach Phrase leicht hervorgehoben. Intro, Outro und Break bleiben gleichmäßiger als Strophe und Chorus. Das sind Taktakzente, keine Erkennung von Kick oder Snare.

Die Lichtfläche reicht von L1 links außen über L4 und R1 in der Mitte bis R4
rechts außen. Die Bank liefert Grund- und Akzentfarbe. Auf Beat 1 übernimmt
die Vorschau Änderungen an Phrase, Bank, Mood und Energie. Neue Farben
blenden über zwei Beats ein, unabhängig von den Bewegungsschritten.
Mood beeinflusst Geschwindigkeit und Sättigung. Die verfügbare Energie
beeinflusst Farbe und Helligkeit der Grundpalette.

| Phrase | Farbverteilung und Bewegung |
| --- | --- |
| Intro / Outro | Der gedimmte Fächer startet im Intro außen und im Outro innen. L2 und R3 leuchten beim Durchlauf sanft warmweiß. |
| Verse | Gespiegelter Farbverlauf mit Gruppenwechseln. L3 und R2 übernehmen Warmweiß abhängig von der Song-Energie (20–50 % vor dem Dimmen). |
| Bridge | Verlauf von L1 bis R4 mit denselben Warmweiß-Akzenten wie in der Strophe. |
| Break | Ruhiges Warmweiß mit schwachem Puls auf beiden Traversen. Auch bei bestätigtem Wechsel entfällt der helle Vollflächenakzent. |
| Chorus / Drop | Auf Beat 1 und 3 wandert ein Warmweiß-Akzent über L4/R1, L3/R2, L2/R3 und L1/R4. Im Chorus antwortet die aktive Backtruss bei Gruppenwechseln abwechselnd mit dem inneren und äußeren Paar. Im Drop spielen alle zwölf Spots gemeinsam. |
| Buildup | Die Front öffnet sich in vier Bewegungsschritten von innen nach außen und wird bis Schritt acht heller. Ab Schritt fünf läuft hinten ein zweiter Spot spiegelbildlich mit. Dies gilt auch für Pre-Chorus und Up. |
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
Grün grob/fein, Blau grob/fein, Warmweiß grob/fein gemäß der
[Herstellerbelegung](https://apelabs.com/en/manual/apecoin/dmx.html).
Logischer Dimmer und Masterdimmer werden vor der abschließenden Quantisierung
auf alle vier Farbwerte angewendet; es gibt keinen eigenen Dimmerkanal.
Das Profil ist eine getestete Datenumrechnung ohne Patch oder Gerätekonfiguration.
DMX-Modus und Adressen werden später manuell eingestellt;
Standalone-Einstellungen, Presets, Gruppen und Pairing bleiben unberührt.

### Twinkly-Fanning über Pro DJ Link

Für die GUI brauchst du den benachbarten Checkout `twinkly-lights` mit
`src/live.ts`. Trage die IPv4-Adresse der TWI190GOP (Firmware 2.8.3) in
`.env.local` ein, zum Beispiel `TWINKLY_IP=192.0.2.1`, und starte den
Dev-Server neu. Aktiviere **Connections → Twinkly → Beatsynchron steuern**.
Der Server folgt Pro DJ Link unabhängig vom geöffneten Tab. Der Schalter
gilt für alle Clients. Beim Ausschalten stellt der Server den vorherigen
Modus wieder her. Nach dem Serverstart ist die Ausgabe aus.
Das Vite-Log zeigt den Startzustand, die Client-IP beim Schalten und
Variantenwechsel. Bei lokalem Zugriff erscheint die Loopback-Adresse.
Die Wiederherstellung wird erst nach Prüfung am Controller gemeldet.

Alternativ kannst du bei ausgeschaltetem GUI-Schalter im zweiten Terminal
in `prodj-beats` den Sender mit der tatsächlichen Adresse starten.

```sh
npm run twinkly -- 192.0.2.1
```

Die rekordbox-Phrasen des aktiven Decks bestimmen das Fanning.

- **Smooth** für Intro, Bridge, Break, Down und Outro
- **Classic** für Strophen, Groove, Instrumental, Up, Build-up und Pre-Chorus
- **Cascade** für Chorus und Drop

Gleiche Effekte laufen über Phrasengrenzen hinweg weiter. Die letzten zwei
Beats vor einem Wechsel blenden zur nächsten Variante über, bei einem
einzelnen Beat entsprechend kürzer. Die acht Beats lange Bewegung und der
Farbverlauf behalten ihre Position auch beim Variantenwechsel.
Ohne erkannte Phrase gilt der Wechsel alle 32 Beats. Bei bekannter
Trackposition folgt die Animation auch Sprüngen. Ohne Trackposition
zählt sie lokal und verwendet keine Phrasenzuordnung.
Ab dem ersten Live-Beat mit gültigem Tempo überbrückt die Animation einen
fehlenden Beat im letzten Tempo. Fehlt auch der nächste, blendet sie über
einen halben Beat aus. Empfangene Trackpositionen haben immer Vorrang. Ohne Tempo-Master darf genau ein Deck aktuelle Beats liefern.
Das Gerät bleibt bis zum ersten Beat im bisherigen Modus. Danach wird es
bei Pause, unklarer Quelle, manueller DMX-Steuerung oder Blackout dunkel.
Der DMX-Master regelt die Helligkeit. Ctrl+C stellt den vorherigen
Betriebsmodus wieder her. Keine parallele Anmeldung an der Kette starten.

### Lokales Art-Net-Monitoring mit Protokol

Im bestehenden Astro/Vite-Entwicklungsprozess läuft ein einzelner Monitor-Sender.
Er liest den TypeScript-Empfänger über `ws://127.0.0.1:8787/events` und verwendet
dieselbe Session und RGBW-Berechnung wie die Vorschau. Ein 30-Hz-Ausgabezyklus tastet
die Übergänge ab; ausschließlich echte Master-Beats schalten die Muster weiter.
Browser-Tabs und `?source=replay` steuern diesen Live-Monitor nicht.

Ziel ist fest **127.0.0.1:6454**, Art-Net **Universe 0**. In Hexler Protokol
ARTNET aktivieren und Universe 0 wählen. Die zwölf Spots belegen:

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
| B1 | 65 | 65–72 |
| B2 | 73 | 73–80 |
| B3 | 81 | 81–88 |
| B4 | 89 | 89–96 |

Jedes Paket enthält 512 Kanalwerte; 97–512 bleiben 0. Protokol zeigt die einzelnen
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

Die Vorschau steuert **keine Hardware** an. Die physische Art-Net-Ausgabe
wird in Connections separat aktiviert.

### Weitere Geräte und Ansichten

#### Ape Lights

Die vierte Karte in **Connections** verlinkt auf die
[Ape-Lights-Testseite](http://localhost:4325/apelights/). Dort kann der
Dev-Server auf dem Mac selbst nach einem CONNECT suchen und eine direkte
Bluetooth-Verbindung aufbauen. Die Lichtausgabe muss separat freigegeben
werden. Neben der Gruppensteuerung gibt es eine experimentelle
[Einzelsteuerung über BLE-DMX](../apelabs/dmx/README.md#einzelsteuerung-in-ape-lights)
für zwölf ApeCoins in Gruppe 1 mit Messung der BLE-Übertragungsrate.
Mit `npm run ape:test` lässt sich der
[Hardwaretest für acht Front-ApeCoins](../apelabs/dmx/README.md#hardwaretest-für-acht-front-apecoins)
offline und ohne Bluetooth vorab ansehen. Mit `npm run ape:test -- --compare`
zeigt die Vorschau den [Vergleich der BLE-Schreibmodi](../apelabs/dmx/README.md#vergleich-der-ble-schreibmodi).
Mit `npm run ape:test -- --full` erscheint die Vorschau für den
[96-Kanal-Test mit zwei Gruppen](../apelabs/dmx/README.md#hardwaretest-mit-zwölf-apecoins).
[Ablauf und Hardwarestand](../apelabs/connect/README.md#ape-lights-testseite)

Die Karte selbst zeigt bestehende Bluetooth-LE-Verbindungen
des Server-Macs zu Ape Labs CONNECT (Namensmuster `APE-9-0-<Nummer>`).
Der Dev-Server liest dafür etwa alle fünf Sekunden den macOS-Systembericht,
solange mindestens ein Connections-Tab den Status abonniert. Decks und
Lighting allein lösen auch im Replay keine Bluetooth-Abfragen aus. Im DMX-Modus kann Bluetooth
deaktiviert sein. Aus einer fehlenden Verbindung lässt sich der Betriebsmodus
nicht bestimmen.

#### Zweitanzeige auf dem iPad

Ältere Browser ohne Modulunterstützung oder `structuredClone` wechseln zu
`http://<LAN-Adresse>:4325/ipad/`. Die ES5-Ansicht für Safari 9 ist als zweiter
Bildschirm des XDJ-XZ auf dem iPad 2 im Querformat (1024 × 768) ausgelegt.
Für den Start ohne Safari-Leisten `/ipad-start.html` in Safari öffnen,
über Teilen zum Home-Bildschirm hinzufügen und das Symbol starten.
Die statische Startseite lädt erst beim Start über das Symbol die Live-Ansicht.
Wenn Safari das Symbol nicht speichern kann, bieten die Startseite und die iPad-Ansicht unter **Connections** das
unsignierte Profil `/prodj.mobileconfig` an. Nur im vertrauten
LAN installieren. Vorher prüfen, dass der einzige Webclip auf die aktuelle
Adresse des eigenen Servers zeigt (`http://<LAN-Adresse>:4325/ipad/`). Das Profil ist unter
Einstellungen → Allgemein → Profile entfernbar. Bei einem Adresswechsel
das Ziel in `src/pages/prodj.mobileconfig.ts` und die Hinweise auf der
Startseite aktualisieren und das Profil erneut installieren.
Der Server muss dafür erreichbar bleiben.
Decks zeigt beide Player übereinander, den Master und zwölf Leuchten.
Je nach verfügbarer Analyse folgt die Waveform der Spielzeit und die
Phrasenleiste dem Track-Beat. Fehlende Beats erzeugt der Browser nicht.
Der Server liefert unter `/api/inputs/events?view=ipad` verdichtete Daten
mit bis zu zehn Updates pro Sekunde. Die weiteren Tabs bieten RGBW-Pegel,
DMX-Regler und den Twinkly-Schalter. Geräteauswahl, djay und Replay bleiben in der Hauptansicht.
Das Öffnen sendet keine Steuerbefehle. Die Regler steuern dieselbe Ausgabe
wie am Mac. Nach Serveränderungen den gemeinsamen Starter neu starten.

## English

### Setup and start

Requirements are **Node.js 22.23.4 or newer** and **npm 9.6.5 or newer**. For live
data, the computer must reach the XDJ-XZ Pro DJ Link network. A tablet must be
able to access the computer running the application.

```sh
npm ci
npm run dev
```

`npm run dev` runs the web app and TypeScript receiver together in the
foreground. `Ctrl+C` stops both processes. `npm start` is equivalent.

To use djay Pro while rekordbox is open, run `npm run dev -- --osc-only`
instead. The web app defaults to djay OSC for this session and skips the
Pro DJ Link receiver, leaving UDP 50000–50002 available for rekordbox.
OSC still requires UDP 10000. Press `Ctrl+C` to stop the web app. For the
XDJ-XZ, run `npm run dev` again once the Pro DJ Link ports are free.

Open `http://localhost:4325/` or `http://<LAN-address>:4325/` on the LAN.
For mDNS, allow the local hostname in `server.allowedHosts` in `astro.config.mjs`
and open `http://<hostname>.local:4325/`.

### Connections and decks

Discovered Pro DJ Link devices, OSC decks and Art-Net devices appear in the
VS Code terminal. For automatic login, set the device MAC announced by
player 1 in the ignored local `.env.local` file, for example
`PRODJ_LINK_XDJ_MAC=02:AB:CD:00:00:01`. The shell takes precedence. Once
XDJ-XZ IDs 1, 2 and 33 share an IP and player 1 matches the configured MAC,
the receiver joins as player 5 without a browser, even with a new IP at
startup. **Connections** cannot override this target. Without a configured
target or adapter, select the XDJ-XZ manually in **Connections**.
The local adapter setting `PRODJ_LINK_MAC` is separate.

Vite listens for OSC over UDP on port 10000. Use `127.0.0.1` for djay Pro
on the same Mac, or the LAN address shown in **Connections** for devices on
the same subnet. Incoming senders appear by IP in the terminal and in
**Connections**. Decks and Lighting process one selected djay Pro sender.

The landing page previews **Decks**, **Lighting** and **DMX Control**.
Open those workspaces from the header. Decks shows reception and
available players on the right side of its footer. The Lighting footer shows
the artist and title in the centre and the Art-Net sender on the right. **Connections** (`/connections/`) in
the header shows discovered Pro DJ Link devices, OSC decks and Art-Net
devices with their status.

The **Decks** and **Lighting** checkboxes in Connections assign sources
independently. Replay appears under Demo in the Pro DJ Link card. You can also
select a detected OSC deck to override automatic tempo selection. Each tab keeps its assignments
in the URL. Existing `?source=` links still work. The original `/?source=replay`
link still opens the deck demo. Art-Net output uses the automatic source
configured on the server.

The [OSC pilot](../djay-pro-osc/README.md#osc-pilot-in-prodj-beats) can feed both
the preview and Art-Net with automatic tempo source selection or a manual
deck override. In automatic mode a detected sweep between decks 1 and 2
can blend colors and truss gains and transfer the clock on the incoming
deck’s first beat of a bar. During these transitions, reported channel
faders weight each deck’s contribution. They can attenuate brightness even
when a phrase is unknown. Missing values preserve the existing crossfade.

**Connections → DMX-Ausgabe** lists output universes reported via
ArtPollReply in numeric order per IP address. Mirrored outputs sharing a
universe appear as one target. Selecting a candidate leaves the active
output unchanged. Each device shows the time, direction and type of the
last observed packet. BLE traffic is visible only through Ape Lights.
Sending a packet does not confirm delivery.

### OSC capture

Open **OSC** next to **Connections** and select **⏺ Aufnahme starten** in the
list footer before playing tracks in djay Pro. The page shows reception, saved beats, sections
and positions per deck. The table lists recent playbacks in the capture and
their track coverage. Missing artist and album details are marked **Library**
when the OSC history can match them unambiguously.
**⏸ Aufnahme stoppen** in the list footer ends compact capture. Decks and
Lighting continue to receive OSC. The page footer shows the sender and most
recent packet received. Select the OSC sender in **Connections**.
While capture is off, the preview below the decks shows up to 20 live events
and their SQLite destination, `track_events`. Preview entries stay in memory.
The existing OSC history continues separately.

### Library browsing

The optional [metadata import](../../data/README.md#librarysqlite) creates a private
library outside the project. Run `npm run library:analysis` afterwards to add
beat grids and phrases, then `npm run library:media` to import waveforms,
three-band data and artwork. Use `npm run library:sync` for incremental updates
and `npm run library:check` for validation. Run `npm run library:lighting` to
link verified lighting banks. [Live and replay](../../data/README.md#live-und-replay)
fill missing track data from the private library on unambiguous matches.

**Library** (`/library/`), between Decks and Lyrics, lists active tracks
from the local SQLite import (`.local/library.sqlite` or `PRODJ_LIBRARY_PATH`).
The filters search the entire catalog by title, artist, album and key.
The album filter defaults to the disc and track order from rekordbox. When
multiple entries for the same album position refer to the same audio file,
the list shows the most recently added catalog entry.
The list shows track metadata and available analysis data.
**RB** shows the original rekordbox track ID and **LRCLIB** the saved LRCLIB ID.
The development server opens the import read-only.
For a track with a saved LRCLIB ID and missing synchronized lyrics, the refresh
icon in **Actions** runs the same single-track import as
`npm run lyrics:id:syncedLyrics`. The Lyrics icon appears after a successful import.
For linked tracks, Library also finds previously imported LRCLIB lines when
title or album punctuation differs and the duration differs by up to two
seconds. The artist and release must match.
The manual request logs the LRCLIB JSON response in the local Vite terminal.
It prints the `syncedLyrics` field below as an LRC block with one timestamp
and its text per line.
In **Actions**, the **Lyrics** subtitle icon opens synchronized lines from the local
SQLite cache or a matching LRC file. The **Lighting** spotlight icon opens imported
rekordbox analysis and the linked lighting bank when the link is unambiguous.

Drag the column header edge in **Library**, **Fixtures** or **Rigs** to resize a data column, or focus the handle and use the arrow keys.

### Lyrics preparation

Run `npm run lyrics:check` to validate UTF-8 `.lrc` files directly inside
`.local/lyrics`. Set `PRODJ_LRC_DIR` in `.env.local` to use another folder.
The check counts files and timestamps and uses title, artist, album and duration
to measure coverage of active tracks in the existing local rekordbox import
(`.local/library.sqlite` or `PRODJ_LIBRARY_PATH`). It prints aggregate counts.
`/lyrics/` matches the
current OSC track to a local LRC file by title `[ti:…]` and artist `[ar:…]`.
When both sides provide album or duration, different albums and duration
differences over one second are excluded. The optional LRC tags are
`[al:…]` and `[length:MM:SS]`. Multiple matches remain unresolved.
When OSC omits the artist, Lyrics can use the local rekordbox import if all
active entries with the same title and a duration within one second name the
same artist. This fallback applies only to Lyrics.
Use `npm run lyrics:import-sylt -- /path/to/track.mp3` or
`npm run lyrics:import-lrc -- /path/to/track.lrc` to copy timed lyrics for
one uniquely identified rekordbox track into `.local/lyrics.sqlite`.
Reimporting the same recording replaces its entry. A SQLite match takes
priority and displays `SQLite · SYLT` or `SQLite · LRC`. The source file
is not required at playback time.
For track preparation, run `npm run lyrics:id:syncedLyrics -- 3396226` to
import `syncedLyrics` for one LRCLIB ID via
`https://lrclib.net/api/get/{id}` into `.local/lyrics.sqlite`.
When importing via a linked LRCLIB ID in the Library, the app validates the
provider's track metadata. Suffixes such as “CD 1” or “(Special Edition)” may
differ when the release otherwise matches. A linked ID import can accept
omitted collaborators and remaster annotations if the main artist, title,
release and duration match.
After validation, the app stores
the timestamps under the Library track's metadata.
Without an ID argument, the same command keeps the existing
library-based search flow via `https://lrclib.net/api/search?q=...`.
The import sends a `User-Agent` header (`ProDJ Beats Lyrics/0.1 ...`
by default). Override it with `PRODJ_LRCLIB_USER_AGENT` in `.env.local`
when needed.
For missing Library IDs, `npm run library:lrclib:backfill -- --limit 20` previews
results for up to 20 active tracks. The metadata lookup checks title, artist
and album. Exact duration takes priority, with a one-second tolerance if
there is no exact match. Add `--write` to save unique IDs. The command does not
fetch lyrics.

When no LRC file matches, `/lyrics/` reads SYLT from an MP3 in the same folder
or from the uniquely identified local rekordbox file. ID3v2.3 and ID3v2.4
with millisecond timestamps are supported. The view shows `MP3 · SYLT` as
the source. To test a tagged copy, place it in the lyrics folder and temporarily
keep any matching LRC file outside that folder.
For a unique match, `/lyrics/` shows the line at the reported OSC playback
position. Empty timed lines clear the display.
When the playing track uniquely matches a Library entry with a saved LRCLIB
link, `/lyrics/` and `/artwork/` can also use local lyrics matched against
that Library entry's metadata.

### Artwork display

The **Artwork** tab directly after **Lyrics** opens `/artwork/`.
The artist, track title and album from the local library appear above the
active djay Pro OSC track's cover. Local lyrics at the OSC playback position
appear below the cover. The server sends artwork and local lyrics for queued
decks over the same event stream once the required OSC metadata arrives.
The page displays the leading deck at the handoff. Multiline cues and lines
sharing a timestamp appear together.
When there is no match or the cue is blank, the area stays empty.
Matching uses the title, duration and any available
artist and album metadata. A missing or ambiguous cover shows a placeholder.
If the library cannot match the track, the page displays the available OSC metadata.

### Fixtures and rigs

The next tab, **Fixtures** (`/fixtures/`), opens the catalog page. **Rigs**
(`/rigs/`) follows for the lighting rig.
Add, edit and remove named fixtures with a device profile in the catalog.
The dev server saves catalog changes locally and loads them on the next visit.
The catalog starts with the existing fixtures from the rig. Remove the placement from both the saved and active
rig before deleting the fixture from the catalog.
On wide desktop screens the fixture list uses the same compact row spacing as
the Library. The trash button for a placed fixture offers to clear its assignment in the
saved draft. Apply the draft in **Rigs** explicitly to update DMX output.
Use the edit action to change the fixture's name and DMX start address in the
same row. You can enter an optional start address when creating a fixture or
editing an unplaced fixture. The catalog uses it for later assignment.
For placed fixtures, the address updates the saved rig draft.
Apply the saved patch in **Rigs** to use it for DMX output.
The **Universe** column comes before the DMX start address. When adding or
editing a fixture, choose **0**, **1**, or **–** (unassigned). The catalog
stores the intended Art-Net universe and updates the saved rig draft for placed
fixtures. Apply the draft in **Rigs** to route fixtures to their assigned
universe. Unassigned fixtures follow the first target.
The **PURElight MUVY SpotOne** has separate **11CH** and **12CH** catalog profiles.
Choose the profile that matches the mode in the fixture's **CHND** menu.
SpotOne fixtures can be placed in the rig draft. Address validation uses the
selected profile's channel count. Live DMX in 11-channel mode requires an explicit
Art-Net universe and a fixed aim verified on each mounted fixture.
Automatic lighting can run pan and tilt sweeps when calibrated targets are set.
[Fixture documentation and channel map](../purelights/muvy-spotone/README.md)
The **Venue** column is a placeholder. Choose a **Truss**, then a **Position**
configured for that truss in **Rigs**. Selecting a position saves the placement.
“–” clears an assignment in the draft. New placements need a DMX start address.
Apply the draft in **Rigs** to use it for DMX output.
The list filters by name, device profile, DMX start address, truss and position.
Select the corresponding column header to sort in either direction. The table
footer offers add and Markdown copy actions. Copy exports visible fixtures
in the current order without the actions column.
On wide desktops, **Rigs** fills the content area and shows the left and right
fixture lists side by side. At tablet widths the lists are stacked.
Select a truss name to expand or collapse its settings and fixture list.
Create the trusses and their lighting positions in **Rigs**, then save the
draft. Drag a fixture by its handle onto a target row, or select the handle
with a click or the keyboard and choose the drop button. Fixtures retain their
DMX addresses when moved. Dropping onto an occupied standard position swaps two
placed fixtures. Multiple fixtures at a custom position can be reordered.
Save the draft to persist the changes. You can also change or clear placements
with **Truss** and **Position** in **Fixtures**.
Custom position names can be reused on different trusses. For a new
position, Rigs uses the signal of the truss's first custom position or a default signal.
**Rigs** displays saved assignments for review and has the explicit
action to apply the patch for DMX.

### Lighting preview

The right side of the Lighting footer shows the selected Art-Net target
address, output universe and current sender status.
Each moving head’s tower preview shows the beam and its direction. Pan is
horizontal and tilt vertical. The target point and axis markers remain
visible with the dimmer closed. The readout shows colour, dimmer level,
the active gobo DMX value and both axis values.

![Adaptive Lighting-Vorschau mit acht RGBW-Spots / Adaptive lighting preview with eight RGBW spots](../images/prodj-beats-lighting-preview.jpg)

*Earlier development stage: group exchange during a verse at 126.13 BPM. Mood and
phrase control effect speed; new profiles take effect on beat 1. The screenshot
shows the eight virtual spots without local device addresses. The browser view
is a preview with no hardware output of its own.*

#### Physical Art-Net output

ProDJ Beats enables **DMX Control** at startup for the last selected Art-Net
outputs. Switch off **DMX Control** in **Connections** to keep it off across
restarts. On first startup, the Showtec NET-2 configured in `.env.local`
(universe 1) is used unless `ARTNET_SHOWTEC_ENABLED` is set to `false`.
Without a known destination, the app waits for a selection. Choose a second
destination in **Connections** to send to two distinct output universes.
Reported input ports are listed in discovery. The sender uses UDP 6454 unicast.
The first output and the local Protokol monitor receive the primary frame.
The second output receives only fixtures assigned to its universe.

Disabling output, switching destinations and orderly shutdown send a zero
frame to the previous destination. Network failures and abrupt exits can
prevent the fixture from receiving blackout. The GUI reports UDP send
status. Discovery remains available when hardware output is disabled.

#### DMX Control

Open `/dmx/` for manual RGBW and intensity per spot or for the Left and Right
groups. Group sliders set the selected parameter on every spot in the group.
Manual mode works without a DJ source. Switching to Automatic restores the
configured live source. Master dimmer and blackout apply in both modes.
Blackout sends zero frames until released in the console.

The development sender shares settings across all browsers until restart. It
starts in Automatic at 100% master dimmer, with blackout released and manual
spots dark. Select and enable the Art-Net target in **Connections**.
The **Monitoring** dropdown there shows the setup for Protokol or another
Art-Net app listening on `127.0.0.1:6454` (Universe 0) on the development computer.
Controls are unavailable in static builds.
[vLight](https://github.com/kryops/vlight) inspired the controls.

Preview and output use the same Ape Labs RGBW 16-bit fixture profile, with DMX
channel order red coarse/fine, green coarse/fine, blue coarse/fine and warm white
coarse/fine. The preview uses the encoder's dimming and 16-bit quantization,
then converts the resulting linear levels to sRGB for display. Warm white is an
approximation, not a measured LED/display calibration. This display conversion
does not change hardware values.

Four equal-width rings show red, green, blue and warm white intensity from
the outside in. Each coloured arc starts at twelve o’clock and grows clockwise
in proportion to its channel’s 16-bit level. Fine ticks mark tenths of a turn.
The remaining arc stays dark grey. The centre behind the DMX
start address shows the RGB mix or warm white and turns black when all
are off. Below each spot label (L1–L4 or R1–R4), a narrow 10° cone and a pool
of light on the floor show the ApeCoin's combined colour and brightness.
In the default rig these eight spots form the front truss. The back truss has
four centred spots at DMX start addresses 65, 73, 81 and 89.
**Lighting** shows the trusses with occupied positions from the saved draft and
the active patch. Fixtures appear with their catalog names and DMX start
addresses. It labels draft changes and
assignments that only exist in the active patch. Sent DMX values appear on
their corresponding active fixtures. In automatic mode,
beat 1 of each bar compares the two-second smoothed waveform energy with
the track average. Five percentage points above it selects the Front Truss
alone, five points below it selects the Backtruss alone. Between thresholds
the current solo remains active. A drop overrides the solo and brings both
trusses in together. Crossfades last one beat. Without a valid
waveform or position, the front leads by default. Breaks, pre-choruses and
build-ups then use the back with 20% front light, and choruses and drops
use both trusses. B1–B4 run their own chase in the
base and accent colours and use dimmed warm white during breaks.
In **DMX Control**, each Backtruss spot has its own RGBW and dimmer controls.
Automatic mode uses the first two additional RGBW trusses in rig order as
Midtruss and Backtruss 2. The former alternates inner and outer pairs while
the latter runs a reverse chase. Patterns repeat every four fixtures in rig
order. Both hold steady during a wash. Manual routing stays unchanged.
Heads with a Tilt target stay dark at home. During synchronized sweeps, colours and
fixed gobos change every four seconds.
Verses and grooves trigger sweeps on the second observed downbeat,
pre-choruses and builds on the first. Long sections can repeat after four bars of rest.
Default colours cycle on beat one of each four-bar block through the base
palette, red/yellow, the base palette and green/blue. The cycle follows the
track beat when available and counts received beats otherwise. Named colour
banks retain their palettes. Breaks remain warm white.
RGBW patterns continue at 15% of their current level with one-second fades
before and after each sweep. Pan requires a calibrated target on each participating head.
The centre of the footer shows the current track as `Artist | Title`. If the artist is unavailable,
it shows the title alone. A dash indicates that the title is unavailable.

**Art-Net · gesendet** displays the last frame successfully submitted to UDP
for all twelve ApeCoins (DMX 1–96). Live view uses the four 16-bit values per
spot from `lastFrame`, matched by ID and start address, including manual levels,
master dimming and blackout. Reloading starts with the latest sender snapshot.
These values do not confirm reception or physical colour.

A disconnect, patch mismatch or one second without a fresh frame clears the
preview with a status message and sends no blackout. Disabled output uses
the local preview. Replay always uses its own simulation. Track and energy
follow the source selected in the tab. The shared sender status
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

**Harmonic Lighting** uses the Camelot key when the bank is missing, unknown
or `default`. Each number advances 30° around the color wheel, with red at 1,
green at 5 and blue at 9. Minor (A) has higher saturation than its relative
major (B). djay Pro uses the playback key first, then the song key.
Pro DJ Link uses the player key or the matched library key. The lead deck
adopts changes on beat one and fades over two beats. Crossfades blend both
decks’ palettes.

Without a recognized bank or key, the established phrase pairs apply.
The colors are
blue and green for intro/outro, yellow and red for chorus,
red and blue for breaks and green and blue for verses or unknown phrases. The phrase
determines the spatial distribution. A separate waveform energy
envelope smoothed over two seconds adjusts saturation and limits hue shifts to
±8 degrees and subtly modulates dynamic brightness. Live and replay share
the same calculation.

**Phrase anticipation** uses the last four beats before a unique contiguous
rekordbox phrase of a different known kind. Brightness steps down to 70%.
Before a build it follows 100%, 85%, 90% and 100%. The palette prepared on
beat one contributes up to 30% during the last three beats without switching
RGB and warm white early. Gaps, ambiguous boundaries and unknown sections
skip preparation.

djay Pro announces the next section without a start time. The prepared fade
takes effect only on a matching downbeat confirmation. Colors fade over one
beat for choruses and drops, one and a half for builds and three for breaks
and outros. Other changes retain the usual two beats. Patterns and trusses
follow the current section.

The effective **lighting bank** owns the base palette. Mood controls speed;
phrases control staging and related accents within that color family. For
`mid · chorus · cool`, blue/violet replaces yellow/red, with all eight spots
alternating with groups and smooth fades. Calm phrases are less saturated; the
chorus adds stronger, related accents. These are ProDJ Beats
interpretations, not reproductions of original rekordbox lighting macros:

| Bank | Contribution alongside phrase, mood and energy |
| --- | --- |
| `default`, unknown or missing | Camelot or phrase base colours alternating with red/yellow and green/blue |
| `cool` / `warm` | Blue/cyan/violet or amber/orange/gold, softer fades and pulses |
| `natural` | Green/mint/olive, reduced saturation, softer fades and pulses |
| `hot` / `vivid` | Red/orange/magenta or cyan/violet/magenta, retaining smooth fades |
| `subtle` | Pastel blue/lavender, reduced saturation, doubled step length, long fades, half pulse strength |
| `club-1` | Blue/indigo/violet, slightly more saturation, softer fades and reduced pulses |
| `club-2` | Violet/teal/magenta, doubled step length, softer fades and pulses |

Bank changes latch on beat 1, alongside mood and phrase. No bank speeds up the
existing profile; step lengths stay within 1–8 observed beats. Energy shifts the base palette by up to eight degrees. There are no random color changes,
additional strobe pulses or device-microphone analysis. The mixer displays the current tempo master’s
beat, phrase, phrase progress, mood, bank and bank source. Pending style changes wait for beat 1. Live, replay,
preview and DMX share the same style calculation.

#### Light patterns and colours

The eight Front Truss RGBW-PAR spots complement the track display with:

- **Fanning:** mirrored light sequences travelling out and back.
- **Smooth fades:** colors and brightness blend between beat events; the musical
  phrase determines the color palette.
- **Beat pulses:** brightness pulses at the master tempo, with a stronger accent
  on beat 1.

The rig runs from L1 on the far left through L4 and R1 at the centre to R4
on the far right. The bank supplies the base and accent colours. Phrase,
bank, mood and palette energy changes take effect on beat one. Colours fade
over two beats independently of movement steps. Mood shapes speed and
saturation. Available energy shapes the base colours and brightness.

| Phrase | Colour distribution and movement |
| --- | --- |
| Intro / outro | A dimmed fan starts at the outer edges for intros and in the centre for outros. L2 and R3 use soft warm white as the chase passes. |
| Verse | Mirrored gradient with group exchanges. L3 and R2 use warm white scaled by song energy (20–50% before dimming). |
| Bridge | Gradient from L1 to R4 with the same warm white accents as the verse. |
| Break | Quiet warm white with a gentle pulse and no full-rig cue on entry. |
| Chorus / drop | Warm white accents move outwards on beats one and three through L4/R1, L3/R2, L2/R3 and L1/R4. During chorus group changes the active rear truss alternates inner and outer pairs. Drops bring all twelve spots together. |
| Buildup | The front opens from the centre over four movement steps and brightens through step eight. From step five a second spot mirrors the rear chase. Pre-chorus and Up use the same movement. |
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
bytes in red coarse/fine, green coarse/fine, blue coarse/fine, warm white coarse/fine
order according to the [manufacturer mapping](https://apelabs.com/en/manual/apecoin/dmx.html).
The logical and master dimmers scale all four colors before final quantization;
there is no separate dimmer channel. This is a tested data conversion with no patch
or device configuration. DMX mode and addresses will
be configured manually later; standalone settings, presets, groups and pairing
remain untouched.

### Twinkly fans over Pro DJ Link

Keep a sibling `twinkly-lights` checkout with `src/live.ts`. Set the
TWI190GOP (firmware 2.8.3) address in `.env.local`, e.g. `TWINKLY_IP=192.0.2.1`.
Restart the dev server and enable **Connections → Twinkly → Beatsynchron steuern**.
The server follows Pro DJ Link across tabs. All clients share the switch.
Disabling it restores the previous mode. Output starts disabled on server startup.
Vite logs initial state, client IP on switching (loopback for local access),
variant changes and restoration after controller verification.
Alternatively, while the switch is off, run `npm run twinkly -- 192.0.2.1`
in another terminal with the real address. The foreground client waits for live beats.
The active deck’s rekordbox phrases select Smooth for intro, bridge, break,
down and outro, Classic for verses, groove, instrumental, up, build-up and
pre-chorus, and Cascade for chorus and drop. Matching looks continue across
phrase boundaries. Changes fade over the last two beats or less for a
single-beat section. Eight-beat motion and color gradients stay continuous.
Without a recognized phrase the variants rotate every 32 beats. Playback
follows jumps in track position. A local counter drives only the fallback
rotation when track position is unavailable.
From the first live beat with a valid tempo, the animation bridges one
missing beat at that tempo. If the next pulse is also missing, it fades over half a beat. Without a
master only a single active deck can drive playback. The client follows
DMX master gain and goes dark on pause, prolonged beat loss or ambiguous beats, manual
mode or blackout. Ctrl+C restores the previous mode. Avoid competing logins.

### Local Art-Net monitoring with Protokol

A single monitor sender runs inside the existing Astro/Vite development process.
It reads the TypeScript receiver at `ws://127.0.0.1:8787/events`, reusing the same
session and RGBW calculation as the preview. A 30-Hz output loop samples transitions;
only real master beats advance patterns. Browser tabs and `?source=replay` do not
drive this live monitor.

The destination is fixed to **127.0.0.1:6454**, Art-Net **Universe 0**. Enable ARTNET
in Hexler Protokol and select Universe 0. Fixtures L1–L4 start at **1, 9, 17, 25**;
R1–R4 start at **33, 41, 49, 57** and B1–B4 at **65, 73, 81, 89**. Each fixture
uses eight channels. Packets contain 512 channel values; channels 97–512 remain zero.
Protokol displays individual 8-bit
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

The preview has **no hardware output**. Enable physical Art-Net output
separately in Connections.

### Other devices and views

The ES5 `/ipad/` view for Safari 9 turns an iPad 2 in landscape (1024 × 768)
into a second XDJ-XZ display with stacked decks, master and twelve lights.
In Safari, add `/ipad-start.html` to the Home Screen and launch the icon
to open the live view without browser toolbars. The server must stay online.
Where analysis is available, waveforms follow playback time and phrase bars
follow the track beat. The browser never generates missing beats.
`/api/inputs/events?view=ipad` delivers compact updates at up to 10 Hz.
If Safari cannot save the shortcut, the start page and iPad **Connections** link to an unsigned,
removable profile at `/prodj.mobileconfig`. Only install it on a trusted LAN
after checking that its sole Web Clip points to the current address of your
server (`http://<LAN-address>:4325/ipad/`).
Remove it under Settings → General → Profiles.
Other tabs show RGBW levels, DMX and Twinkly. Device
selection, djay and replay require the main interface.

The Ape Lights test page is available from **Connections**. It lets the
server Mac connect to an Ape Labs CONNECT via Bluetooth. Light output
requires a separate enable action. See the [Ape Lights test page notes](../apelabs/connect/README.md#ape-lights-testseite).
