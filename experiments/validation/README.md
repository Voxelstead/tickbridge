[Tickbridge](../../README.md) · [Befunde](../asterfall/BEFUNDE.md) · [Ergebnisse](../../docs/field-study.md)

# Tickbridge anhand der Asterfall-Studie prüfen

Die Szenen und das Spiel sind Kontrollfälle. Die produktive Implementierung liegt in `native/`, `plugins/` und den gemeinsamen Werkzeugen. Die Versuche laden keine experimentellen Patches. Drei weitere Entwürfe und die kleineren Grenzfälle laufen unabhängig von Asterfall in [den Produkttests](../../docs/native-verification.md#building-and-play-workflows).

## Ohne lokale Testwelt nachrechnen

Um die veröffentlichten Zahlen zu prüfen, genügt Node 24 ohne weitere Installation.

```sh
node experiments/validation/check.mjs
```

Der [Auswerter](check.mjs) liest die [Messdaten](../../docs/evidence/field-trials.json), die [Versionsmatrix](../../docs/evidence/studio-matrix.json) und zwei gespeicherte Ansichten. Er prüft ihre Zuordnung, vergleicht Endzustände und rechnet unter anderem die Mediane der Weg-, Gruppen- und Kameravergleiche mit vertauschten Kontrollprogrammen nach. Für eine unabhängige Wiederholung in Minecraft die folgenden Schritte verwenden.

## Voraussetzungen

Aus dem Projektstamm mit Rust 1.88+, Node 24 und der unveränderten Studie unter `experiments/asterfall`. Für die Vergleichszahlen wurde Node 24.24.0 eingesetzt. Die ersten beiden Befehle bereiten die Tests vor. Der dritte prüft die historischen Messdaten.

```sh
cargo build --release --locked
npm ci --ignore-scripts
node experiments/asterfall/check.mjs
```

- Für die veröffentlichten Windows-Vergleiche den ersten Befehl für beide Stände durch `node tools/native-release.mjs` ersetzen. Verwendet wurden Rust 1.100.1, Ziel `x86_64-pc-windows-gnu` und die jeweils eingecheckte `Cargo.lock`. Das [Werkzeug](../../tools/native-release.mjs) neutralisiert lokale Pfade und den Linker-Zeitstempel. Dasselbe Verfahren gilt für die serielle Kontrolle der großen Vorschau. Die SHA-256-Werte stehen in den [Messdaten](../../docs/evidence/field-trials.json). Die Messungen einzelner Zwischenstände sind im [Bericht](../../docs/field-study.md) gesondert bezeichnet.
- Ohne `TICKBRIDGE_TEST_EXE` verwenden die Prüfclients den lokalen Release. Für einen anderen Stand den absoluten Pfad angeben. `TICKBRIDGE_RENDER_CONTROL` zeigt für die Vergleiche mit dem [vorherigen Stand](https://github.com/Voxelstead/tickbridge/commit/69c72445a99e18aa2ee49eacab456cffe33c0633) auf dessen separat gebaute Release-Datei. Diese Variable gehört nur zu den Bild-, Design- und Startvergleichen.
- Für Tokenzahlen ein separates Verzeichnis verwenden. Dort `npm install --ignore-scripts --no-audit --no-fund --save-exact gpt-tokenizer@4.1.2` ausführen. `TICKBRIDGE_TOKENIZER` auf dessen absoluten Pfad setzen. Gezählt werden die Argumente und einmal `structuredContent` als kompaktes JSON in `o200k_base`. Ohne Zähler entfallen diese Werte. Katalog, Bildkosten, JSON-RPC-Rahmen, Generatorcode, vorbereitete Dateien und tatsächliche Abrechnung des Modells sind separat zu betrachten.
- Bei jedem Aufruf entsteht ein neuer privater Lauf unter `runtime/asterfall` oder `runtime/matrix`. Bestehende Welten und Messergebnisse bleiben erhalten. [input.mjs](input.mjs) erzeugt das Tor über MCP, gleicht es mit einer ggf. vorhandenen `arch.schem` ab und prüft die Sollgeometrie gegen die archivierten Prüfsummen. Andere Arbeitskopien von `arch.schem` gehören in einen eigenen Projektordner.

## Ohne Server

```sh
node test/native-design.mjs
node experiments/validation/protection.mjs
node experiments/validation/aperture.mjs
node experiments/validation/insignia.mjs
node test/native-render.mjs
node test/native-design-bench.mjs
node test/native-discovery.mjs
node experiments/validation/design.mjs --portfolio --sweep
node experiments/validation/locate.mjs
```

Der Bildvergleich prüft die dekodierten RGB-Werte. Die beiden PNGs `north-crop.png` und `north-scene.png` entstehen mit `--portfolio` im neuen Analyseordner. Die Auswertung nennt ihre SHA-256-Prüfsummen unter `extent`. Der Designbenchmark prüft je Aufgabe nacheinander vier Aufwärmproben und zehn ABBA-Folgen. Das ergibt je Variante 20 Werte. Die Zeiten umfassen die lokale SDK-Anfrage bis zur Antwort. Tokenisierung, Auswertung und der gesondert genannte Aufbau liegen außerhalb der Messung. `--quick` ist für eine Funktionsprüfung gedacht.

Die kleine Kameraserie verwendet acht Durchgänge von `node test/native-render.mjs`. Im ersten zeigt `TICKBRIDGE_RENDER_CONTROL` auf den früheren Release, `TICKBRIDGE_TEST_EXE` auf den geprüften. Danach die beiden Werte bei jedem neuen Start tauschen. Jeder Durchgang beginnt und endet mit der Kontrolle und startet dazwischen zwei Prozesse der anderen Fassung. Die Versuche nacheinander ausführen. Die Summen enthalten 132 Bilder pro Prozess. Für p50 und p95 einer Ansicht zählen 20 Aufrufe je Fassung und Durchgang. `proof` fasst die Prüfsummen aller PNGs und ihrer Zielpunkte pro Ansicht zusammen. Für die folgenden Versuche wieder den aktuellen Release als `TICKBRIDGE_TEST_EXE` wählen.

Für die großen Vorschaubilder eine zweite Arbeitskopie desselben Quellstands ohne lokale Konfigurationsdateien anlegen. Nur in dieser Kopie in [camera.rs](../../native/render/camera.rs) die Schwelle `p.width * p.height >= 128 * 1024` durch `p.width * p.height >= usize::MAX` ersetzen. Dadurch bleibt die alte serielle Farbberechnung für jede erlaubte Bildgröße aktiv. Den Release der Kopie mit denselben Compileroptionen erstellen, für diesen einen Vergleich `TICKBRIDGE_RENDER_CONTROL` auf dessen ausführbare Datei setzen und im unveränderten Hauptverzeichnis `node test/native-render.mjs --previews` ausführen. Die PNG-Dateien der drei veröffentlichten Bilder und die Zielpunkte werden geprüft. Die getrennte Betriebssystemmessung der CPU-Zeit und des Arbeitssatzes ist unter Linux und Windows verfügbar.

`native-discovery.mjs` startet für jede Messung ein neues Programm und liest den Katalog und den Status ohne Anmeldung im Spiel. Nach einem Aufwärmen pro Modus folgen fünf Wiederholungen von vier balancierten Folgen. Jede Variante belegt in diesen vier Folgen jede Startposition genau einmal. Der Speicherwert stammt aus dem Betriebssystem nach dem Statusaufruf. Für beide Messreihen die zusätzliche Schemaprüfung über `TICKBRIDGE_CHECK_INPUT` deaktiviert lassen.

`insignia.mjs` prüft die [Kompassrose](../../examples/compass.mjs) auf einem gewölbten Schild. Der Test erzeugt zunächst eine gemeinsame Vorlage und vergleicht Rechtecke, Punktabfragen mit zusammengefassten Reihen und ein Polygon. Die Messung zählt jeweils bis zum neuen Modell. Sie schließt Vorlagenerstellung und Beweisschritte aus. Der unabhängige Punktvergleich fordert für alle drei Ergebnisse die gleichen 225 Koordinaten und Farben. Für den Konturvergleich liest ein separater PNG-Decoder das Differenzbild bei Breite 768. Die Sollmaske entsteht aus einer geometrischen Punktprüfung für jede Pixelmitte. Die drei zusätzlichen Versuche messen den Einfluss von `minFill` bei Entwurfsbreite 384. Zum Schluss prüft eine feste Zufallsfolge 80 Umrisse von drei bis 64 Punkten in beiden Umlaufrichtungen. Auf einem einzigen sichtbaren Block sind Fläche und Schwellwert unabhängig berechenbar.

`aperture.mjs` baut 18 kleine Fassaden. Je sechs mögliche Hindernisse liegen vor einer Goldfläche. Zwei Kameras haben unterschiedlich große Zielprojektionen. Für jede vorgeschlagene Änderung mit `uncover.max=2` prüft der Test im Einzelrender alle 6 Einzelblöcke und 15 Paare. Er vergleicht Entfernung, obere und untere Eichenstufe. Die Prüfung umfasst die tatsächlichen Pixelgewinne aus beiden Richtungen, das Optimum und die kleinste nötige Zahl an Änderungen. Als Kontrolle wird auch die für Luft gewählte Stelle mit der jeweiligen Stufe nachgebaut. In den Messdaten folgt `score` der genannten Reihenfolge. `gain` enthält den Zugewinn je Blickrichtung und `reuseGain` denjenigen bei Wiederverwendung der Luftauswahl.

`protection.mjs` vergleicht eine Rückkamera, sechs Rückkameras und den ganzen Bereich für die Augen auf dem Deck. Alle drei Varianten laufen nach dem Aufwärmen 24 Mal in wechselnder Folge. Gemessen wird nur der jeweilige Auswahlaufruf. Anschließend wird die Vorlage eingebaut und die veränderte Szene aus 85 Positionen mit zwei Auflösungen geprüft. Die Varianten gewähren unterschiedlich starken Schutz und wählen deshalb unterschiedliche Blockmengen aus.

`design.mjs` prüft die drei Entwurfsstände, 27 überlagerte Pläne, Tragfähigkeit, Wege, Farbverläufe und Sichtbarkeit. `--portfolio` ergänzt weitere Kameras, `--sweep` die Winkelstichprobe. [silhouette.mjs](silhouette.mjs) prüft den vollständigen Vordergrund nochmals per Projektion der Quader. `locate.mjs` sucht wiederkehrende Bauteile aus einem Ausschnitt, variiert sie und vergleicht den geänderten Entwurf vollständig mit einem separat berechneten Ergebnis.

## Auf einem isolierten Server

Erforderlich sind ein vollständiges JDK 25 in `JAVA_HOME` und ein [vorbereitetes Profil 263](../../docs/native.md#run-a-paper-development-cycle) mit bestehender Zustimmung zur Minecraft-EULA. Erst `node cli.mjs doctor --profile 263` ausführen. Den Laborport freihalten. **Immer nur einen Live-Versuch gleichzeitig** starten. Skripte und Java-Quellen vor dem Ausführen prüfen. Die Testplugins laufen mit den Rechten des lokalen Benutzers.

```sh
node experiments/validation/orientation.mjs
node experiments/validation/gates.mjs
node experiments/validation/site.mjs --layers --separate
node experiments/validation/site.mjs --layers
node experiments/validation/site.mjs --templates
node experiments/validation/site.mjs --whole --separate
node experiments/validation/site.mjs --whole
node experiments/validation/site.mjs --whole --direct
node experiments/validation/site.mjs --whole --direct --wayfinding
node experiments/validation/site.mjs --separate
node experiments/validation/site.mjs
node experiments/validation/counter.mjs
node experiments/validation/round.mjs --separate
node experiments/validation/round.mjs --grouped
node experiments/validation/round.mjs --full-markers
node experiments/validation/round.mjs
```

| Versuch | Vergleich und Abnahme |
| --- | --- |
| `orientation` | Paper-Zustände und Kollisionsformen aus der ursprünglichen Prüfung. Alle angebotenen Transformationen über MCP importieren und exportieren. Überdecktes Volumen, Richtungsvektoren, belegte Viertel und eingeschränkte Lagen getrennt prüfen. |
| `gates` | Vier gedrehte Tore mit einer lokalen Änderung. Einzelrezepte, Vorlage und vier Stempel jeweils mit Erstellung, zweitem Leser und Rücknahme. |
| `site --layers` | 27 Pläne. `--separate` vergleicht die zweite Sicht per eigenem Aufruf. Sonst übernimmt `mc_construct` die vollständige Leserprüfung. |
| `site --templates` | Zwölf Teilpläne, davon fünf wiederverwendbar. Die anderen 15 Einbauten durch Drehung, Versatz und lokale Varianten erzeugen. |
| `site --whole` | Eine Sollgeometrie mit offen ausgewiesener Luft als Ausgangsentwurf. Baugruppen prüfen, dann vor Ort freigeben. `--direct` spart die erneute Modellanfrage je Gruppe. `--wayfinding` prüft zusätzlich eine kleine Sichtkorrektur, deren Rücknahme und den vollständigen Export. |
| `site` ohne Bauoption | Ursprünglicher Wechsel A → B → A → B. Fremde Änderung, Unterbrechung, zwölf Zwischenaufnahmen, kontrollierter Neustart, neu aufgenommene Zustände und Rückweg. Dieser historische Fall erzeugt gezielt die 40 fehlerhaften Befestigungen ohne strenge Haltprüfung auf einer wegwerfbaren Testfläche. Für reale Entwürfe die strenge Prüfung verwenden. |
| `counter` | Vier Spieler, drei Händler und zwei Anläufe je Händler. Serverstrahl, Klick, Seite, Zielpunkt, vier Verdeckungen und exakte gegenüber minimalen Kaufbeständen. |
| `round` | Acht Spieler, neue Verbindung, geteiltes Depot, Brücken, Kämpfe, Sieg und vollständiger Reset. `--separate` führt Einzelabfragen aus. `--grouped` fasst Leser zusammen. `--full-markers` verwendet kompakte Schritte mit allen Markern. Der Standard referenziert einen zuvor geprüften vollständigen Markersatz. |

Die Hilfsbefehle der Labore setzen feste Ausgangspunkte und kontrollieren Zustände. Die Erweiterung um drei weitere Startpunkte für den Revisionsversuch wird nur in der privaten Testkopie des Prüfplugins kompiliert. Der Bau erfolgt über die regulären Werkzeuge. In der Spielprüfung richtet das Spielplugin den Ausgangszustand ein. Die Vollkontrolle nach Bau oder Spiel nutzt neun Aufnahmen desselben Spielers einschließlich Luft. Die Zeitpunkte unterscheiden sich.

### Unveränderte Langzeit- und Schutzprüfungen

Dafür eine eigene Arbeitskopie mit derselben ausführbaren Datei, den ursprünglichen Skripten, leerem `runtime/asterfall` und dem vorbereiteten Profil 263 verwenden. Der historische Generator schreibt feste Dateinamen. In dieser separaten Kopie `ASTERFALL_DESIGN` auf `play` setzen. Die [Abnahmeanleitung](../asterfall/REPLAY.md) beschreibt den Versuchsaufbau. Der Zeitversuch dauert eine vollständige Partie.

```sh
node experiments/asterfall/pilot.mjs
node experiments/asterfall/map.mjs
node experiments/asterfall/charge.mjs probe-tnt --compact
node experiments/asterfall/maintenance.mjs probe-axe guard --compact
node experiments/asterfall/endurance.mjs probe-time --compact
```

Die Auswertung kann zusätzlich mit `--originals PFAD` den Ordner `runtime/asterfall` **dieser Kopie** einlesen. Berücksichtigt werden die drei zugehörigen Prüfberichte und die Kennung der ausführbaren Datei.

### Weltzugriffe und Kontrollfassung

Für die Wegmessungen in [der Studie](../../docs/field-study.md#wege-und-ausschnitte-in-der-geladenen-welt) sind drei Builds relevant.

| Windows x64 · Anfang der Prüfsumme | Verwendung |
| --- | --- |
| `8982e529f4e8` | Früherer Release aus dem oben genannten Git-Stand |
| `988f719716cf` | Unmittelbar vor der Wiederverwendung einer Chunk-Spalte. Alle sonstigen Änderungen an der Bewegungsphysik und am Wegfinder sind enthalten. |
| `82f82cec833e` | Aktuelle Fassung mit lokalem Spaltenzugriff |

Das [Differenzprotokoll](columns.patch) dient ausschließlich der Wiederholung des **zweiten** Vergleichs. Um den Zwischenstand zu bauen, in einer **separaten, entbehrlichen Kopie** des untersuchten Projektstands folgende Befehle ausführen. Die Kopie braucht dieselben Quelldateien, Versionsdaten und Anleitungen wie das Hauptverzeichnis. Bei einer Abweichung im ersten Schritt die Messung dieses Zwischenstandes auslassen.

```sh
git apply --check --reverse experiments/validation/columns.patch
git apply --reverse experiments/validation/columns.patch
node tools/native-release.mjs
```

Der Patch lässt sich in beide Richtungen prüfen. Beim Rückweg wurden alle acht Dateien byteweise gegen die frühere Fassung verglichen. Die Prüfsumme des zugehörigen Quellstands beginnt mit `a6263d65a126`. Die neue Fassung hat den Anfang `a740ad85631f`. Die Prüfsummen der Programme können von Compiler und Zielplattform abhängen.

Für jede Reihe im **unveränderten** Hauptverzeichnis achtmal nacheinander `node test/native-queries.mjs` ausführen. Im ersten Durchlauf `TICKBRIDGE_QUERY_CONTROL` auf das jeweilige Vergleichsprogramm und `TICKBRIDGE_TEST_EXE` auf den aktuellen Build setzen. Beide Werte sind absolute Pfade. Vor jedem weiteren Durchlauf die Werte vertauschen. Danach beide Variablen zurücksetzen. Für die Zeiten keine weiteren Lasttests gleichzeitig starten.

Die erste Reihe vergleicht den früheren Release mit der aktuellen Fassung. Die zweite vergleicht den Zwischenstand mit der aktuellen Fassung. In den Berichten gilt die Zuordnung `A = baseline` und `B = binaries[binary]`. Diese Zuordnung vor dem Zusammenfassen gemäß der jeweiligen Prüfsumme ausrichten. Jede Reihe umfasst acht Welten mit je vier Clientprozessen, acht Aufgaben und jeweils 400 gemessenen Anfragen. Die fünf Aufwärmaufrufe pro Prozess und Aufgabe zählen nicht mit. Die geforderten Weglisten und Paletten haben feste Prüfsummen je Aufgabe. Die Zeilen für `open`, `slab`, `rise`, `detour`, `far`, `local`, `region` und `large` stehen in dieser Reihenfolge in den Tabellen. Das Weltmuster bleibt für den Vergleich eingefroren. Für das 50. Perzentil einer geraden Anzahl von Messwerten zählt der untere der beiden mittleren Werte.

### Gruppen und Speicher

Für die Zeitreihe über acht Welten `node test/native-batch.mjs` achtmal einzeln ausführen. Beim ersten Durchgang `TICKBRIDGE_BATCH_CONTROL` auf die frühere Fassung und `TICKBRIDGE_TEST_EXE` auf die neue setzen. Beim zweiten Durchgang beide Werte vertauschen. Diesen Wechsel bis zum Ende beibehalten. Die Prozessreihenfolge pro Welt ist immer Kontrolle, Test, Test, Kontrolle. Zuordnung für die Auswertung über die Prüfsumme der Binärdatei vornehmen. Bei umgekehrter Belegung ist `A` die neue Version. Danach beide Umgebungsvariablen zurücksetzen. Die Handler-Zeiten stehen in Mikrosekunden unter `runs[].handler`. Sie umfassen jeweils 512 neue Anfragen oder 64 identische Wiederholungen und schließen den Transport zum SDK aus.

Der optionale [Speichertest](allocations.rs) arbeitet mit zwei vorbereiteten Clientzuständen ohne Serververbindung. Er misst die Zahl und Größe der Anforderungen vom Einlesen des JSON-Arguments bis zur Ausgabe als strukturiertes Ergebnis mit Textkopie. Der Test legt unter `runtime/allocations-…` eine eigene Kopie mit einer eigenen Cargo-Datei und eigenem Build-Verzeichnis an. Sein zusätzlicher Zähler [stats_alloc 0.1.10](https://docs.rs/stats_alloc/0.1.10/stats_alloc/) gehört ausschließlich zum Testprozess.

```sh
cargo info stats_alloc@0.1.10
node experiments/validation/allocations.mjs
```

Der [Starter](allocations.mjs) kompiliert offline. Die regulären Rust-Abhängigkeiten des jeweiligen Stands müssen bereits im Cargo-Cache liegen. Für eine Gegenprobe kann als einziges Argument der Pfad zu einem weiteren **vertrauenswürdigen** Checkout folgen. Vor dem Ausführen den Code dieses Checkouts einschließlich Build-Skripten prüfen. Nach 32 Aufwärmaufrufen folgt je der Median aus 512 neuen Aufträgen. Die letzte Zahl umfasst angeforderte Bytes einschließlich positiver Größenänderungen. Freigaben werden davon nicht abgezogen. Die Zeitwerte mit eingeschaltetem Zähler sind für den Geschwindigkeitsvergleich ungeeignet.

### Übergabe kurzer Wegsuchen

[Der zusätzliche Vergleich](../../docs/field-study.md#kurze-wege-und-gleichzeitige-anfragen) untersucht eine verworfene Variante. Im Produkt bleibt die aufwendige Suche auf einem Hintergrundthread. Eine direkte, ebene Strecke kann schon vor der Suche beantwortet werden.

1. Den regulären Release A separat aufbewahren. In einer frischen, entbehrlichen Arbeitskopie des untersuchten Projektstands das [Versuchspatch](dispatch.patch) erst mit `git apply --check experiments/validation/dispatch.patch` prüfen und mit `git apply experiments/validation/dispatch.patch` anwenden. Das Patch ändert drei Rust-Dateien und erweitert den Testclient um gleichzeitige Anfragen. Es gehört nicht zum Installationsweg.
2. In dieser Kopie mit `node tools/native-release.mjs` die Variante B bauen. Unter Windows x64 begann ihre SHA-256-Prüfsumme mit `26987e66f0f6`. Beschrieben ist der Ablauf für denselben Compiler und die gleichen Sperrdateien wie oben. Den Testclient aus der Versuchskopie für beide Programme verwenden. Der ursprüngliche Testclient lag für den Versuch außerhalb des Quellbaums, daher kann der Fingerabdruck der Testumgebung beim Nachstellen abweichen. Die Binärdateien sind durch eigene Prüfsummen identifiziert.
3. Je achtmal `node test/native-queries.mjs` und separat `node test/native-queries.mjs --resources` ausführen. Beim ersten Durchgang `TICKBRIDGE_QUERY_CONTROL` auf A und `TICKBRIDGE_TEST_EXE` auf B setzen, dann jeweils tauschen. Die Anfragen laufen in einem frisch eingerichteten, eingefrorenen Vanilla-Testserver auf 26.4.1. Die Zustimmungen, Konten und Voraussetzungen entsprechen den anderen Vanilla-Läufen.
4. Eine Gruppe enthält vier oder 16 Anfragen an denselben Client. In der dritten Gruppe ist jede vierte Anfrage ein Umweg. Danach wird ohne Warten eine Statusabfrage eingereiht. Die beiden Zeitmessungen enden, sobald alle Wege beziehungsweise die Statusantwort vorliegen. Die ersten zehn Gruppen jeder Art dienen dem Aufwärmen. Es folgen je 100 Messungen. Die gesonderte Ressourcenreihe umfasst zusätzlich die Einzelabfragen und alle Aufwärmschritte. Sie erfasst CPU-Zeit und den Arbeitssatz des Rust-Prozesses vor dem Abmelden.
5. Die Ausgabeordner mit `experiments/validation/summarize.mjs` auswerten. `queries.bursts` im jeweiligen Bericht enthält `4-0`, `16-0` und `16-4`. Der zweite Wert bezeichnet den Abstand zwischen Umweganfragen. `work` erfasst Suchknoten und Bewegungsticks. `queryResources` enthält die getrennten CPU- und Speichermessungen. Danach die ursprünglichen Binärpfade wiederherstellen.

## Messdaten und Fehler

Die erste Ausgabe nennt den Laufordner. Bei einem Fehler den ersten fehlgeschlagenen Schritt, `calls.jsonl`, `audit.json` und ggf. das private Serverprotokoll prüfen. Denselben Befehl für eine neue Welt wiederholen. In der Achterpartie sind genau zwei Ablehnungen eines veralteten Markers beabsichtigt.

`node experiments/validation/relay.mjs` prüft den Zwischenspeicher ohne Minecraft. Er muss die eingelesenen Bytes jeweils genau einmal und in richtiger Reihenfolge zustellen, wenn der Client verbunden bleibt, sich regulär abmeldet oder die Verbindung abrupt zurücksetzt. Der Test erzwingt die jeweilige Reihenfolge über die Socket-Ereignisse. Fehlen die gepufferten Daten oder ist die Verbindung zum Server schon vor dem Senden verloren, bricht der Versuch ab.

Für `node experiments/validation/departure.mjs 1.21.9` gelten die [Voraussetzungen für Vanilla](../../docs/native-verification.md#isolated-game-tests). Für den direkten Vergleich `TICKBRIDGE_LEAVE_CONTROL` auf die frühere Binärdatei setzen. Ein lokaler TCP-Zwischenserver hält die Bytes des letzten Schritts zurück und leitet sie in ihrer ursprünglichen Reihenfolge weiter, auch wenn der Client die Verbindung schon beendet hat. Je sechs Durchgänge mit null und neun zusätzlichen Clientticks. Die Wartezeit ab Beginn des Abmeldens wechselt zwischen 200, 260 und 320 ms. Nach jeder Anmeldung zählt der Abstand zur Zielposition. Der letzte Einzelversuch mit 1.200 ms prüft ausschließlich den Abbruch mit `noReply`. Den ausgegebenen `vanilla-…`-Ordner an die Auswertung übergeben. `--quick` ist für die Fehlersuche gedacht.

Für die zusätzliche Lastprüfung auf Vanilla 26.4.1 werden eine vorhandene EULA-Zustimmung im isolierten Labor und die [Voraussetzungen für Vanilla](../../docs/native-verification.md#isolated-game-tests) benötigt. Für `node test/native-queries.mjs` die frühere Binärdatei in `TICKBRIDGE_QUERY_CONTROL` angeben. `node test/native-stream.mjs` prüft 160 Reisen mit Änderungen außerhalb des Sichtbereichs. Für `node test/native-batch.mjs` dieselbe frühere Binärdatei in `TICKBRIDGE_BATCH_CONTROL` angeben. Diese Messung prüft die gleichzeitige Auswertung von Spielerbedingungen und das Wiederholen bereits abgeschlossener Aufrufe. Alle drei `vanilla-26.4.1-…`-Ordner sind für die Auswertung geeignet.

Für eine kompakte Auswertung die **Ordnernamen** aus den Ausgaben angeben, ohne den Pfad. Die folgenden Namen sind Platzhalter.

```sh
node experiments/validation/summarize.mjs analysis-XXXXXX insignia-XXXXXX aperture-XXXXXX protection-XXXXXX whole-XXXXXX integrated-XXXXXX design-XXXXXX motion-263-XXXXXX --tables --out results.local.json
```

Die Auswertung prüft Pflichtbedingungen und schreibt nur ausgewählte Felder in eine neue Datei. `--tables` vergleicht den Platzbedarf der aktuellen Blockdaten im Quellbaum mit derselben Information ohne die gemeinsame Tabelle. `raw` und `packed` enthalten jeweils die Bytezahl vor und nach der Zusammenfassung. Die Größe der ausführbaren Dateien steht beim Bildvergleich unter `binaryBytes`. Für `design` den vollständigen Designbenchmark verwenden, für `render` den Paarlauf mit Kontrollprogramm und für `motion` die Variante `--reference`. Große Unterschiede bei der Zeit sind bei einzelnen Weltläufen nur Hinweise. Gruppen immer mit gleichem Prüfumfang vergleichen. Die Rohberichte, privaten Welten und Startdateien bleiben lokal.
