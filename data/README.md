# Lokaler Lighting-Cache / Local lighting cache

`lighting.sqlite` enthält private rekordbox-Lightingdaten und bleibt außerhalb
von Git, einschließlich Journaldateien. Schema und Zugriff liegen in
`src/infrastructure/lighting-database.ts` (Schema-Version 1, Node `node:sqlite`,
keine zusätzliche Dependency). Die Originaldatenbanken werden nie beschrieben.

Import aus konsistenten Kopien von `LightingDB/user.db3` und `macro.db3`, ohne
aktive WAL-/Journaldateien, im Projektordner:

```sh
npm run lighting:import -- /path/to/snapshot/user.db3 /path/to/snapshot/macro.db3
```

Der transaktionale Import bewahrt Track-/Phrasenzuordnungen, Initialmakros,
Lightingdaten, Makro-Pattern, Zuordnungen, Geräte-Rollen und Makro-Timelines in
`rb_*`-Tabellen. `source_snapshot` enthält Pfad, SHA-256, Größe und Importzeit.
Identische Snapshots werden nicht erneut geschrieben; Fehler rollen den gesamten
Refresh zurück. `track_identity` hält ausdrücklich bestätigte lokale Identitäten
und deren Nachweis. `lookup(masterDbId,songId)` erfordert eine eindeutige lokale
Bibliotheksidentität; Player-/Slot-/Export-IDs sind keine globale Track-ID.

Banknummern werden aus `macro_pattern.pattern` interpretiert: 1 cool, 2 natural,
3 hot, 4 subtle, 5 warm, 6 vivid, 7 club-1, 8 club-2. Andere Werte bleiben unbekannt.
`macro_pattern_id` ist ein separater Schlüssel und keine Banknummer. Eigene
Phrasen-Overrides bleiben mit `macro_id` und `initial_macro_id` erhalten.

`CachedEventSource` reichert Live und Replay über denselben Parser/Session-Fluss
an. Titel, Künstler, exakte Dauer in Millisekunden und SHA-256 von
`JSON.stringify(phrases)` müssen genau einer bestätigten `track_identity` entsprechen.
Keine unscharfe Suche, keine Gleichsetzung von Export- und Bibliotheksnummern.
Fehlende, mehrdeutige oder nicht verfügbare Treffer ändern die Player-Bank nicht.
Der App-Server liest die [Bibliothek](#live-und-replay) oder bei fehlender Datei
`data/lighting.sqlite` und
stellt `POST /api/lighting-cache` bereit; der zentrale Sender nutzt denselben Resolver.
Ereignisse bleiben bis zum Ende einer Abfrage geordnet; HTTP-Abfragen brechen nach
zwei Sekunden ab. Verbindungsverlust oder Abmelden verwirft ausstehende Antworten.

Das kanonische v2-`structure`-Ereignis behält `bank` als Player-Wert. Das optionale
`cachedBank` enthält die effektive Bank, `origin=sqlite`, lokale Bibliotheks-/Song-ID
und die SHA-256-Werte des User- und Makro-Snapshots. So kann eine angereicherte Aufzeichnung auch
ohne lokale Datenbank wiedergegeben werden. Die Session zeigt effektive Bank und
Herkunft, die GUI zusätzlich den Player-Wert. Trackwechsel, Entladen und
Verbindungsverlust entfernen die Zuordnung mit den übrigen Track-Assets.
Bestehende Regeln für Bankwechsel auf Beat 1 gelten auch für Cache-Banken.
Makro-Timelines sind persistiert, werden aber noch nicht als Original-Lichtshow
abgespielt. Neu angelegte oder ersetzte Cache-Dateien erfordern einen Neustart des
bestehenden gemeinsamen Dev-Prozesses; laufende Lookup-Ergebnisse werden pro
Subscription begrenzt zwischengespeichert.
Es wird keine SQLCipher-Zugangsinformation gespeichert. `master.db3` des
rekordbox-Gerätekatalogs und private Venue-/Gerätekonfigurationen sind nicht Teil
des Imports. Öffentliche Beispiele und Tests verwenden ausschließlich synthetische Daten.

## English

`lighting.sqlite` is a private local cache, excluded from Git with its journals.
The versioned schema and repository use Node's built-in `node:sqlite` without new
dependencies. Run the command above with consistent copies of LightingDB's
`user.db3` and `macro.db3`. Sources open read-only; active WAL/journals are rejected.
Imports are atomic, retain source hashes and timestamps, and skip identical data.
Track/phrase assignments, overrides and macro timelines are preserved in `rb_*`
tables. Confirmed identities and their evidence live in `track_identity`.

Lookups require the pair `(master_db_id,song_id)` from the local library. Export
IDs or player slots must not be assumed equivalent. Bank comes from the pattern's
`pattern` field, not its `id`; unknown values stay unknown. No credentials are
stored. `CachedEventSource` enriches live and replay through the same parser and
session, including the central lighting sender. Exact title, artist, duration in
milliseconds and the complete phrase JSON SHA-256 must match one verified identity.
Missing, ambiguous or unavailable results preserve the player bank. Runtime cache
access is read-only; original databases are never accessed. The existing app server
provides `POST /api/lighting-cache`; HTTP lookups time out after two seconds, keep
events ordered and discard pending results on disconnect/unsubscribe.

The optional v2 structure `cachedBank` records the override and snapshot provenance,
while `bank` retains the player value. Enriched recordings can replay without the
local database. The GUI labels the source and original bank. Track change, unload
and connection loss clear the association; style changes still latch on beat 1.
Persisted macro timelines are not yet played as original rekordbox light shows.
Restart the existing shared dev process after creating/replacing a cache; lookup
results use a bounded per-subscription memo. Original device catalogs and venue
setups are excluded. Tests contain synthetic data only.

## Weitere Tracks mit der lokalen Bibliothek abgleichen / Synchronize more tracks

Im Projektordner, nach dem Import der Lighting-Snapshots:

```sh
npm run lighting:sync -- /path/to/snapshot/master.db /path/to/rekordbox/share
```

Der Offline-Abgleich startet keine Netzwerkdienste.
Bei verschlüsselten Bibliothekskopien benötigt er das vorhandene
`sqlcipher` und den Schlüssel in der Umgebungsvariable `REKORDBOX_DB_KEY`.
Den Schlüssel aus dem lokalen Passwortmanager nur für den Abgleich bereitstellen.
Optional wählt `SQLCIPHER_BINARY` das SQLCipher-Programm. Keine Schlüssel in
Repository-Dateien, Befehlsargumenten oder Logs speichern. Unverschlüsselte
SQLite-Kopien funktionieren über Node ohne SQLCipher. Nur konsistente Snapshots
verwenden; aktive WAL-/Journaldateien werden abgewiesen.

Der Abgleich verbindet `djmdContent.MasterDBID` und `MasterSongID` mit den
Lighting-Einträgen und liest Künstler, Titel, Dauer sowie `AnalysisDataPath`.
Unterhalb des angegebenen Analyse-Verzeichnisses wird die passende `.EXT` gelesen.
Der gemeinsame TypeScript-PSSI-Parser erzeugt dieselben kanonischen
Phrasen-Fingerabdrücke wie der bisherige Offline-Indexer. Mehrdeutige Bibliotheks-IDs,
fehlende Metadaten/Analysen, defekte Analysen und Pfade außerhalb dieses
Verzeichnisses werden nicht als Zuordnung übernommen. Auch nach dem Abgleich
bleiben identische Metadaten plus Phrasen mehrerer Bibliothekseinträge mehrdeutig.

Die Zuordnungen tragen Bibliotheks- und Analyse-SHA-256 als Nachweis. Generierte
Zuordnungen werden transaktional ersetzt; andere bestätigte Nachweise bleiben
erhalten. Unveränderte Ergebnisse schreiben die Cache-Datei nicht erneut. Vor dem
ersten Abgleich entsteht die private Sicherung `lighting.sqlite-library-sync-backup`
(neben dem Cache, ebenfalls von Git ausgeschlossen). Es werden keine Original-
Bibliotheken, Analysen oder LightingDB-Dateien verändert, keine Netzwerke oder
Hardware angesprochen und keine rekordbox-Makros als Lichtshow abgespielt.
Im reinen Cache-Betrieb können neu abgefragte Tracks den aktualisierten Cache direkt nutzen. Bereits pro Subscription zwischengespeicherte Ergebnisse benötigen einen
Neustart des gemeinsamen Dev-Prozesses, insbesondere frühere Nichttreffer.

From the repository root, run the commands above after importing lighting snapshots.
The offline sync uses the live TypeScript PSSI parser and preserves the previous
canonical phrase fingerprints. It starts no network services. Encrypted library snapshots
require the existing SQLCipher CLI and `REKORDBOX_DB_KEY` environment variable;
plain SQLite snapshots use Node directly. Supply the key from a local password
manager only for the sync process. Never store keys in the repository or logs.
The sync joins library `MasterDBID`/`MasterSongID` to lighting entries, with exact
metadata and a full canonical phrase fingerprint from each referenced `.EXT`.
Missing/corrupt analyses, unsafe paths and ambiguous identities remain unmatched.
Library and analysis hashes preserve evidence. Generated mappings refresh atomically;
unchanged results leave the cache bytes intact. A private, Git-ignored backup is
created before the first sync. Original files and hardware are never modified.
New tracks use the updated cache on load; restart the shared dev process to clear
previous per-subscription lookup results, including earlier misses.

Parser reference: [ANLZ song structure](https://djl-analysis.deepsymmetry.org/rekordbox-export-analysis/anlz.html#_song_structure_tag).
Library schema reference: [pyrekordbox master database](https://pyrekordbox.readthedocs.io/en/latest/tutorial/db6.html).

## library.sqlite

Einmaliger Stammdatenimport aus einer lokalen rekordbox-Bibliothek. Beide
Pfade durch absolute Pfade ersetzen. Ein privates Zielverzeichnis außerhalb
des Projekts wählen. Für verschlüsselte Quellen SQLCipher installieren und
`REKORDBOX_DB_KEY` nur für den Import aus dem Passwortmanager bereitstellen.

```sh
npm run library:import -- /path/to/master.db /path/to/private-directory
```

Der Import liest die aktiven Tracks in einer schreibgeschützten Abfrage,
einschließlich bestätigter WAL-Änderungen. Bei einer Kopie auf einen
konsistenten Snapshot achten. Die SHA-256-Prüfsumme in `import_runs` bezieht
sich auf die sortierten, als JSON serialisierten Felder der Quellabfrage
(`metadata-json-v1`). Die Quellversion stammt aus `djmdProperty.DBVersion`.

Das [Schema](../src/infrastructure/library/schema.sql) enthält auch Tabellen
für spätere Schritte. Der Erstimport befüllt Stammdaten, Mitwirkende,
Tonarten, technische Audioeigenschaften, Importnachweis und Qualitätsbefunde.
Wenn die Quelle Playlist-Tabellen enthält, übernimmt er auch Playlist-Ordner,
Playlist-Eigenschaften und die Reihenfolge der Trackeinträge. Datei-, Analyse-
und Bildpfade sind private Metadaten. Bilder, Audioinhalte, Analysedateien,
Cue Points, Tags und History werden nicht eingelesen.
Leere Analysefelder bedeuten hier, dass noch kein Analyseimport erfolgt ist.
Für frei erfasste Textdichter verwendet der Import eine lokale Kennung mit
dem Präfix `lyricist:`. Fehlende Künstler und unbekannte Tempi bleiben NULL.

Die unverschlüsselte Datei entsteht nach Integritäts- und Fremdschlüsselprüfung
als `library.sqlite` im Zielverzeichnis. Das Dateisystem muss Hardlinks
unterstützen. Eine vorhandene Bibliothek wird nicht ersetzt. Dieser Befehl
aktualisiert weder die Bibliothek noch den Lighting- oder Live-Cache.

**English.** Run the command above with absolute paths and a private directory
outside the checkout. Supply `REKORDBOX_DB_KEY` for encrypted sources via
a password manager for the duration of this process only. The first import
reads committed track and available playlist metadata in one read-only query and creates a new, unencrypted
`library.sqlite` on a filesystem supporting hard links. It never replaces an
existing library. Artwork, analyses, cues, tags and history remain
empty. The digest covers the ordered metadata projection. Keep the database
and its backups private.

### Beatgrids und Phrasen

Nach dem Stammdatenimport die Bibliothek sichern und denselben rekordbox-Bestand
verwenden. Der dritte Pfad ist das Verzeichnis, das `PIONEER` enthält.
Bei verschlüsselten Quellen gilt derselbe Schlüsselzugriff wie beim Erstimport.

```sh
npm run library:analysis -- /path/to/private-directory/library.sqlite /path/to/master.db /path/to/share
```

Der einmalige Import vergleicht Quell- und Bibliotheks-IDs, UUID und Pfade.
Fehlende Dateien, mehrdeutige Zuordnungen oder defekte Analyseblöcke führen
zum Rollback. Ein leerer Beatgrid-Block oder ein fehlender Phrasenblock ist
ein Befund für den jeweiligen Track. Die anderen Daten bleiben nutzbar.
Erneuter Import in dieselbe Bibliothek wird abgewiesen.

- `beatgrids.data` enthält die PQTZ-Einträge mit je acht Byte in Big-Endian
  (Taktposition, BPM × 100 und Zeit in Millisekunden). Der vollständige
  optionale PQT2-Block bleibt in `source_files.pqt2_data` erhalten.
- Phrasenpositionen und Beats beginnen bei eins. Das Ende ist exklusiv.
  Bei `PHRASE_END_OUT_OF_RANGE` die Phrasen vor zeitkritischer Nutzung prüfen.
  Der Phrasen-Hash entspricht dem Fingerabdruck des Lighting-Abgleichs.
- `source_files` enthält die Soll- und Istwerte je DAT- und EXT-Datei.
  Abweichungen werden als Warnungen in `validation_issues` erfasst.
  Der SHA-256-Wert des Laufs bezieht sich auf das geordnete Manifest
  aus Song-ID, Pfad, erwarteter Größe, Quellprüfsumme und Datei-SHA-256.

Private SQLite-Kopien unter `.local/` sind Momentaufnahmen. Git und der
Vite-Dateiserver schließen das Verzeichnis aus. Die Arbeitsdatenbanken
bleiben an ihren bisherigen Orten. Es gibt keine automatische Synchronisierung.

**English.** Back up the existing library and run the command above with the
same source library and the directory containing `PIONEER`. This single-use
transaction adds beat grids and phrases. It records source discrepancies and
missing data in `validation_issues`. Missing files, conflicting identities or
malformed blocks abort the import. Copies under `.local/` are private snapshots
excluded from Git and Vite. They do not update automatically.

### Waveforms und Cover

Nach `library:analysis` eine Sicherung der Bibliothek anlegen. Mit denselben
Pfaden und demselben schreibgeschützten Quellzugriff einmalig ausführen:

```sh
npm run library:media -- /path/to/private-directory/library.sqlite /path/to/master.db /path/to/share
```

Der Import prüft die Identitäten und die SHA-256-Werte der bereits verwendeten
DAT- und EXT-Dateien. Die neuen 2EX- und JPEG-Quellen werden in `source_files`
erfasst. Fehlende Pflichtblöcke, falsche Zuordnungen oder geänderte DAT- und
EXT-Dateien führen zum Rollback. Die Arbeitskopie unter `.local/` muss bei
Bedarf separat aktualisiert werden.

| Datei | Vorschau | Detail mit 150 Messpunkten pro Sekunde |
|---|---|---|
| DAT | PWAV, PWV2 | – |
| EXT | PWV4 | PWV3, PWV5 |
| 2EX | PWV6 | PWV7 |

`waveforms.data` enthält die gepackten Originalwerte ohne Blockheader.
Für PWV6 und PWV7 stehen die drei Bytes je Messpunkt für Mitten, Höhen und
Bässe. Die Vorschauen haben keine feste Abtastrate. Unterschiedliche Längen
der Detaildaten bleiben erhalten und werden als Warnung erfasst.

`artwork` speichert JPEG-Originale einmal pro SHA-256. Die Verknüpfung
erfolgt über `tracks.artwork_id`. Ohne Bildpfad (`ARTWORK_MISSING`) oder
ohne passenden Dateieintrag (`ARTWORK_UNREFERENCED`) bleibt sie leer.
Aus der Albumzugehörigkeit wird kein Cover abgeleitet.

**English.** Back up the library after `library:analysis`, then use the same
paths and credentials for the single-use command above. It stores all seven
packed waveforms and links byte-identical JPEGs to one shared artwork row.
Missing cover references and different detail lengths are reported in
`validation_issues`. Changed DAT or EXT sources abort the transaction.

### Inkrementeller Abgleich und Validierung

Nach abgeschlossenem Medienimport die private Bibliothek sichern. Für den
Abgleich dieselben absoluten Pfade und denselben Schlüsselzugriff wie beim
Erstimport verwenden. Die beiden Prüfbefehle benötigen keinen Schlüssel.

```sh
npm run library:sync -- /path/to/private-directory/library.sqlite /path/to/master.db /path/to/share
npm run library:playlists -- /path/to/private-directory/library.sqlite /path/to/master.db
npm run library:check -- /path/to/private-directory/library.sqlite
npm run library:check -- /path/to/private-directory/library.sqlite /path/to/share
```

Der Abgleich liest aktive Stammdaten, Dateiverweise und verfügbare Playlists in einer gemeinsamen
Abfrage. Er vergleicht normalisierte Metadaten und prüft alle referenzierten
Dateien per SHA-256. Geänderte Dateien werden mit den bestehenden Parsern
neu eingelesen. Unveränderte Blöcke bleiben erhalten. Die Quellhistorie
kennzeichnet ersetzte Verweise mit `superseded`. Erledigte Warnungen behalten
ihren ursprünglichen Eintrag und erhalten einen Zeitstempel in `resolved_at`.
`library:playlists` befüllt gezielt die beiden Playlist-Tabellen eines
bestehenden Imports. Fehlen referenzierte aktive Tracks im Ziel, muss zuerst
der vollständige Abgleich laufen. Smart-Playlist-Regeln werden gespeichert,
und die Quelle bestimmt die verfügbaren Trackeinträge.

`track_lyrics_links` speichert pro lokalem Track höchstens eine ausgewählte
LRCLIB-ID. `track_id` verweist auf `tracks.id`. Erstimport und Abgleich
stellen die Tabelle bereit. Der Abgleich erhält die Zuordnungen zusammen mit
den stabilen Track-IDs. Synchronisierte Textzeilen liegen in `.local/lyrics.sqlite`.

- Neue Tracks erhalten eine interne ID. Entfernte Tracks behalten ihre Daten
  und werden inaktiv. Eine Rückkehr mit derselben Identität reaktiviert sie.
- Bei leerer oder fremder Bibliothek, kollidierenden Identitäten, fehlenden
  Pflichtdateien, ungültigen Blöcken oder Integritätsfehlern wird der gesamte
  Lauf zurückgerollt. Auch neue Tracks benötigen DAT, EXT und 2EX.
- `changed: false` lässt Datei und Importhistorie unverändert. Sonst enthält
  `import_runs` die Anzahl neuer, aktualisierter und deaktivierter Tracks.
  Der SHA-256-Nachweis umfasst die sortierten Metadaten und den Hash des
  Dateimanifests. Die Kopie unter `.local/` bleibt ein separater Schnappschuss.
- `library:check` arbeitet nur lesend. Ohne Quellordner prüft es SQLite,
  Fremdschlüssel, Beziehungen, Analyseabdeckung, Warnungen und Cover-Hashes.
  Mit Quellordner vergleicht es zusätzlich die Dateien der aktiven Tracks
  mit ihren Prüfsummen und den gespeicherten Beat-, Phrasen- und Waveformdaten.
  Die Zahl der Warnungen zählt offene Befunde, keine eindeutigen Tracks.

**English.** Back up the completed private library before running
`library:sync`. The command hashes all referenced files, updates changed
components transactionally and marks removed tracks inactive. Unchanged
runs leave the database untouched. Use `library:check` for an offline,
read-only integrity check. Supply the analysis root for full file verification.
Only the sync command needs access to the source database.

### Lighting-Zuordnungen

Die fertige Bibliothek vor dem ersten Lauf sichern. Im Projektverzeichnis ausführen.

```sh
npm run library:lighting -- /path/to/private-directory/library.sqlite data/lighting.sqlite
```

Der Befehl liest den Lighting-Cache in einer Transaktion und ergänzt die
Bibliothek um `track_lighting` mit einem Nachweis in `import_runs`. Nach
Änderungen an Cache oder Bibliothek erneut ausführen. Unveränderte Zuordnungen
lassen die Datei unverändert. Ein leerer oder fremder Identitätsbestand führt
zum Abbruch. Fehlende und widersprüchliche Einträge erhalten keine Bank.

Für Abfragen `v_track_lighting` über `track_id` verwenden. Die Sicht zeigt nur
aktive Tracks mit passender Bibliotheks- und Song-ID, Titel, Künstler, Dauer
und Phrasenhash. `bank` stammt aus dem Cache, `pssi_bank` aus der Analyse.
`identity_matches` zählt identische Fingerabdrücke im Cache. Bei Werten über
eins ist die Zuordnung nur mit den Bibliotheks- und Song-IDs eindeutig.
`content_id` und `macro_pattern_id` verweisen auf den Lighting-Bestand mit
den angegebenen Snapshot-Prüfsummen. Makros und Phrasen-Overrides bleiben dort.

**English.** Back up the completed library and run the command above after
library or cache changes. It reads the lighting cache without modifying it.
Query `v_track_lighting` by track ID for active, verified links. Library and
song IDs, title, artist, duration and phrase hash must match. A cache fingerprint
with `identity_matches > 1` requires the IDs for disambiguation. The original
PSSI bank remains separate.

### Live und Replay

Der gemeinsame Dev-Server öffnet die fertig verknüpfte Bibliothek unter
`.local/library.sqlite` nur lesend. Alternativ setzt `PRODJ_LIBRARY_PATH`
einen privaten Dateipfad, relativ zum Projekt oder absolut. Nach einem Abgleich
die lokale Kopie aktualisieren und nach einem Dateiaustausch den gemeinsamen
Dev-Prozess neu starten. Zur Laufzeit werden keine Zugangsdaten benötigt.

Der Browser fordert mit `X-ProDJ-Library: 1` am bestehenden POST-Endpunkt
`/api/lighting-cache` die Ergänzungen an. Ohne diesen Header bleibt die bisherige
Bankantwort erhalten. Der zentrale Sender nutzt dieselbe Abfrage direkt.
Nur ein eindeutiger aktiver Treffer aus Titel, Künstler, Dauer und Phrasenhash
liefert Daten. Ein fehlender oder mehrdeutiger Treffer löst keine weitere Suche
im Lighting-Cache aus. Nur wenn die Bibliotheksdatei fehlt, gilt der bisherige
Cache-Betrieb. Bei Lesefehlern bleiben die Quelldaten erhalten.

Das optionale v2-Feld `structure.payload.library` ergänzt fehlendes Album,
Tonart, Jahr, Tempo, JPEG-Cover und die aus PWV5 abgeleiteten 50-ms-Pegel.
Player- und Replay-Daten haben Vorrang. Nur eine zusätzlich eindeutige Bank
aus `v_track_lighting` kann `cachedBank` liefern. Die ursprüngliche Bank bleibt
erhalten. Ohne vollständigen Fingerabdruck gibt es keine Zuordnung. Beatnummern,
Position und Phrasen stammen weiterhin aus dem Ereignisstrom. Angereicherte
Aufzeichnungen können private Daten enthalten und gehören nicht in Git.

Das optionale Feld `structure.payload.library.spectrum` enthält die aus PWV7
abgeleiteten Bandpegel für Pro DJ Link und Replay. Sie ergänzen auch eine
vorhandene Player-Waveform. Für djay Pro liefert eine separate, nur lesende
[OSC-Zuordnung](../docs/djay-pro-osc/README.md) ausschließlich kurze Ausschnitte
der Bandpegel. Sie übernimmt weder Bank noch Phrasen aus der Bibliothek.

**English.** Live and replay share read-only access to the linked
`.local/library.sqlite` or the file specified by `PRODJ_LIBRARY_PATH`.
Restart the shared dev process after replacing it. Only a unique active match
on title, artist, duration and phrase hash can supply missing album, key, year,
tempo, artwork or waveform data. Source assets take priority. A bank override
also requires a unique verified lighting link. The legacy cache is used only
when the library file is absent. Keep enriched recordings private.

## Track-Cache

Der Empfänger erstellt `data/prodj-tracks.sqlite` mit Node SQLite. Die Datei
und ihre Journale sind privat, von Git ausgeschlossen und für den Vite-Server
gesperrt. Der Cache ist unabhängig von `lighting.sqlite`.

Bei rekordbox-Tracks prüft der Empfänger am XDJ-XZ zuerst das Quellmedium.
Der Schlüssel berücksichtigt Geräteadresse, Quellplayer, Slot, Medienname,
Erstellungsdatum, Speicherplatz, Track- und Playlistanzahl, Farbe, Einstellungen,
Tracktyp, ID und Basis-BPM. Fehlende oder unplausible Pflichtangaben führen
zur Live-Abfrage. Die Medienangaben sind ein Indiz für den Exportstand.
Zwei Exporte mit identischen Merkmalen lassen sich darüber nicht unterscheiden.

Die Basis-BPM stammen aus dem Trackdatensatz der Exportdatenbank.
Nur wenn sie mit dem bestätigten Status übereinstimmen, wird der Eintrag
gespeichert. Pitch und Live-BPM sind kein Bestandteil des Schlüssels.

Gespeichert werden Titel mit Beatgrid sowie verfügbare Songstruktur,
Waveform und Cover nach erneuter Medienprüfung. Einträge gelten sieben Tage
und werden beim Start nach Ablauf entfernt. Zum manuellen Leeren bei
gestopptem Empfänger die Cache-Datei entfernen. Der erste unbekannte Track
kann die komplette Datenbankübertragung auslösen. Master, Beat, Pitch und
Wiedergabestatus kommen stets live vom Gerät.
