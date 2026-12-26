# Asterfall nachprüfen

Für den [Spielbetrieb](SPIELEN.md) reicht das Spielpaket. Diese Seite beschreibt den Prüfstand. Alle Befehle laufen vom Tickbridge-Projektstamm aus. Verwendet wurden Tickbridge `69c72445a99e18aa2ee49eacab456cffe33c0633`, Windows, Node 24.24.0, JDK 25, Paper 26.3 Build 277, Protokoll 777 und die gesperrten Projektabhängigkeiten.

## Ohne Server und ohne Installation

```sh
node experiments/asterfall/check.mjs
```

Die Prüfung braucht nur Node 24. Sie rechnet die 120 Beobachtungen aus [pairs.json](evidence/pairs.json) gegen [study.json](evidence/study.json) nach, prüft Summen, Strecken, Änderungsrichtungen, Schutzfälle, Spielbelege und die lokale Schematic, falls sie vorhanden ist. Die Daten sind ein aufbereitetes Protokoll der ursprünglichen Versuche. Eine bestandene Konsistenzprüfung reproduziert keine Serverantwort.

## Vorbereitung für einen neuen Live-Lauf

Eine neue Arbeitskopie mit den Experimentdateien verwenden. Die Skripte schreiben ausschließlich Versuchsdateien nach `runtime/asterfall/` sowie die gewählten Ausgaben unter `experiments/asterfall/`. Gleiche Versuchskennungen überschreiben die betreffenden kleinen Ergebnisdateien. Für die Beispiele sind deshalb neue Namen gewählt. Der Torentwurf und die aktuelle Geometrie werden unter festen Arbeitsnamen gespeichert. Historische Rohaufnahmen vor einem neuen Durchlauf getrennt aufbewahren.

- Rust und Cargo wie in [Native](../../docs/native.md), zusätzlich rustfmt, Clippy, Git, Node 24 und ein volles JDK 25 mit `JAVA_HOME`. Zuerst den unveränderten Release bauen. Cargo lädt dadurch auch die für die isolierten Testkopien nötigen Pakete.
- Ein vorbereitetes **ruhendes** Profil `263` mit bereits ausdrücklich akzeptierter lokaler Minecraft-EULA, geprüften JARs, entpackten Bibliotheken und kompilierten Hilfsplugins ist erforderlich. Den Laborport 45263 frei lassen. Bei einem neuen Profil die [Projektanleitung](../../docs/native.md) beachten. Mit vorhandener eigener Zustimmungsdatei und konfiguriertem Fixture-Cache kann `node fixtures/prepare.mjs 263` den Testbestand vorbereiten.
- Nur einen Live-Lauf gleichzeitig starten. Jede neue Laborwelt entsteht in einem eigenen Ordner unter `runtime/asterfall/paper263/runs/`. Die bestehende Profilwelt wird nicht verwendet. Das Labor erlaubt auf Loopback nur die vorgesehenen Testnamen, Befehle und Aktionen. Der eigenständige Test erstellt nochmals einen separaten Paper-Ordner.
- Für die Tokenmessungen wurde `gpt-tokenizer@4.1.2` mit `o200k_base` außerhalb des Projekts verwendet. `TICKBRIDGE_TOKENIZER` zeigt auf den absoluten übergeordneten Projektordner mit `node_modules/gpt-tokenizer`. Die Kameraauswertung und der Bericht benötigen die Tokenmessungen. Zum reinen Bauen sind sie optional.

```powershell
npm ci --ignore-scripts
cargo build --release --locked
node cli.mjs doctor --profile 263
$a = 'experiments/asterfall'
$env:TICKBRIDGE_TEST_EXE = $null
$env:ASTERFALL_DESIGN = $null
node "$a/pilot.mjs"
node "$a/map.mjs"
node "$a/routes.mjs"
node "$a/tiles.mjs"
```

`pilot.mjs` verwendet die lokale Modellfunktion ohne Spielzugriff, prüft die Vorschauen und exportiert das tatsächliche Tor. `map.mjs` setzt den Entwurf zusammen. Es erzeugt die Ressource `arena.af` für Spiel und Prüfplugin sowie einen lokal berechneten Soll-Export. Nur der folgende Serverlauf erzeugt die unabhängig zurückgelesene Fassung. `routes.mjs` und `tiles.mjs` prüfen Grundriss und Aufteilung.

## Kürzester Weg zum verifizierten Spielpaket

`ASTERFALL_DESIGN` wählt den Stand des Bauwerks. `study` ist der erste Entwurf A. Ohne Angabe oder mit `review` erhältst du B nach der gestalterischen Überarbeitung. **Nur `play` enthält die zusätzlichen Befestigungskorrekturen für das Spielpaket.** Bei einem Wechsel `map.mjs` erneut ausführen. Die Datei `arena.af` und der lokale Soll-Export beziehen sich immer auf den zuletzt erzeugten Stand.

```powershell
$env:ASTERFALL_DESIGN = 'play'
node "$a/map.mjs"
node "$a/routes.mjs"
node "$a/build.mjs" files probe-play --game
node "$a/atlas.mjs" probe-play probe-safe
node "$a/supports.mjs" probe-supported
node "$a/updates.mjs" probe-neighbours play
node "$a/standalone.mjs" probe-install
node "$a/visual/orbit.mjs" probe-safe
node "$a/visual/plates.mjs" probe-safe final hero
node "$a/package.mjs" probe-install probe-safe probe-safe probe-supported probe-neighbours
```

Der Bau startet mit einer leeren Laborfläche. Das Spiel wartet im Studio-Modus. Die 27 Platzierungen erfolgen über `mc_construct`. `atlas.mjs` startet die fertige Welt erneut und verwendet zwei weitere, getrennte Leser mit freigegebenen Exportnamen. `proof.json` muss 2.588.119 bekannte Zellen, 82.088 Blöcke und null Differenzen nennen. Die geprüfte Spielkarte hat SHA-256 `210d3a693bd163ad24563d334053e528f8471e08c7c844fa7bbe913579e87dba`.

`supports.mjs` liest in einer frisch bestückten Spielwelt für jede Sollzelle das Ergebnis von Papers `BlockData.isSupported`. `updates.mjs` setzt und entfernt in einer weiteren frischen Partie Wolle an zwei Stellen. Im Spielstand dürfen keine instabilen Zellen oder Abweichungen nach dem Reset zurückbleiben. `standalone.mjs` startet ohne Hilfsplugins und prüft zunächst die verweigerte Aktivierung ohne Konfiguration. Mit Konfiguration läuft eine Zweierpartie vor und nach einem Neustart. `package.mjs` prüft die Belege, JAR-Inhalt und Ressource, die beobachteten Versionsprüfsummen und anschließend jede aus dem ZIP entpackte Datei. Die Ausgaben liegen in `experiments/asterfall/dist/`.

## Stützwirkung beim Bauen nachprüfen

Die zwei Reihenfolgen sind für das Spielpaket optional. Beide Läufe nutzen die gleichen 27 Teilpläne mit derselben Geometrie, je eine leere Welt und denselben unveränderten Release. `--layers` setzt tiefe Lagen zuerst. `--supports` sortiert je Insel nach Abhängigkeiten. Nach jedem Plan liest eine zusätzliche Probe nur die bereits passenden Zustände in der Welt und prüft deren Halt. Die gesonderten 54 Aufrufe je Lauf gehören zur Messung.

```powershell
node "$a/build.mjs" files probe-sequence --layers
node "$a/build.mjs" files probe-sequence-safe --supports
node "$a/atlas.mjs" probe-sequence-safe probe-sequence-proof
```

## Vergleich mit dem ursprünglichen Release

Für die historischen Vergleiche wird die frühere Fassung B benötigt. `probe-final` bezeichnet den zugehörigen Bau, `probe-map` dessen Rücklesung mit SHA-256 `82c540a57d550690d171bebbf2ed03b51794176dcf401352a4158825f1a777fa`. Der absichtlich fehlerhafte Nachbartest erhält eine eigene, wegwerfbare Welt.

```powershell
$env:ASTERFALL_DESIGN = 'review'
node "$a/map.mjs"
node "$a/build.mjs" files probe-final --game
node "$a/atlas.mjs" probe-final probe-map
node "$a/supports.mjs" probe-weak
node "$a/updates.mjs" probe-fall review
node "$a/prototypes/support.mjs" probe-stencil probe-map probe-safe probe-weak probe-supported probe-final probe-play
node "$a/paired.mjs" probe-pairs 10
node "$a/cases.mjs" probe-cases
node "$a/ascent.mjs" probe-final probe-before baseline
node "$a/auxiliary.mjs" probe-slots baseline
node "$a/layers.mjs" probe-layers
node "$a/counter.mjs" probe-surface baseline
node "$a/prototypes/palette.mjs" probe-palette probe-map
```

`cases.mjs` erfasst beabsichtigte Zurückweisungen. `ascent.mjs` erwartet im Ausgangsstand vier abgelehnte Aufstiege. `auxiliary.mjs` leert ausschließlich das leere Inventar eines Testspielers ohne laufendes Spiel. `layers.mjs` benötigt den finalen Sollplan im Prüfplugin und erzeugt beide Varianten intern. Für einen isolierten Nachbau des früheren Abbruchs ist `node "$a/duel.mjs" probe-break --probe` geeignet. Der erste reproduzierte Verbindungsfehler der Messreihe lag im Abschnitt `bridge18`. Diese negative Probe kann mit einem Fehlercode enden. Sie verwendet eine eigene neue Welt.

### Ersten Entwurf rekonstruieren

Der Bericht benötigt den alten Stand A, die Überarbeitung B und die Spielversion als getrennte Rücklesungen. Nur der Dateilauf ist dafür nötig. Die beiden Zeilen zu Quadern und gemischten Reihen wiederholen zusätzlich den Kostenvergleich. Den ursprünglichen Spiel-JAR vor dieser Sequenz verpacken oder danach erneut über den Endbau prüfen.

```powershell
$env:ASTERFALL_DESIGN = 'study'
node "$a/map.mjs"
node "$a/build.mjs" files probe-old
node "$a/atlas.mjs" probe-old probe-map-old
node "$a/build.mjs" boxes probe-boxes
node "$a/build.mjs" ribbons probe-ribbons
$env:ASTERFALL_DESIGN = $null
node "$a/map.mjs"
node "$a/prototypes/revision.mjs" probe-map-old probe-map probe-delta
```

## Getrennte Testprogramme

[Der Builder](prototypes/candidate.mjs) kopiert die benötigten Quellen in ein neues `runtime/asterfall/trial-*`, prüft und appliziert die Patches nur dort und führt Formatprüfung, Offline-Tests, Clippy und Release-Bau aus. Pro Variante die ausgegebene absolute Programmdatei aus der Zeile `TICKBRIDGE_TEST_EXE` übernehmen. Die folgenden PowerShell-Funktionen erledigen das und bewahren die bisherige Auswahl nur für die Dauer des jeweiligen Aufrufs auf.

```powershell
function New-AsterfallTrial {
    param([string[]]$Parts)
    $lines = node "$a/prototypes/candidate.mjs" @Parts
    if ($LASTEXITCODE -ne 0) { throw 'Testbau fehlgeschlagen' }
    $line = $lines | Where-Object { $_ -like 'TICKBRIDGE_TEST_EXE *' } | Select-Object -Last 1
    if (-not $line) { throw 'Keine Programmdatei' }
    (Resolve-Path -LiteralPath $line.Substring('TICKBRIDGE_TEST_EXE '.Length)).ProviderPath
}
function Invoke-AsterfallTrial {
    param([string]$Binary, [scriptblock]$Run)
    $saved = $env:TICKBRIDGE_TEST_EXE
    try {
        $env:TICKBRIDGE_TEST_EXE = $Binary
        & $Run
    } finally { $env:TICKBRIDGE_TEST_EXE = $saved }
}
```

Die SHA-256-Werte der tatsächlich gemessenen Programme stehen im Feld `environment.binaries`. Andere Compiler, Ausgabepfade oder eine zusätzliche Patchkombination können andere Programmhashes ergeben. Beim Vergleich zweier Kamerawege müssen die Versionen **innerhalb** des Versuchs übereinstimmen. Bei einem Fehler im PowerShell-Block die folgenden von ihm abhängigen Befehle erst nach Klärung ausführen.

### Vorlagen, Spiegelung und räumliche Abdeckung

Die [Vergleichsreihe](copy.mjs) braucht das native Tor aus `pilot.mjs`. Die unabhängige Rücklesung `probe-safe` muss zur Spielkarte gehören. Die Blockzustandsprüfung erzeugt den Eingabebestand für den Vorlagenversuch. Sie prüft Blockzustände über die API des laufenden Servers. Die komplette Tabelle bleibt lokal, der Testbau akzeptiert nur den geprüften SHA-256-Wert. Bei einer Abweichung zuerst die beteiligten Versionen und die Kollisionsunterschiede prüfen.

```powershell
$env:ASTERFALL_DESIGN = 'play'
$env:TICKBRIDGE_TEST_EXE = $null
node "$a/map.mjs"
node "$a/copy.mjs" probe-js mixed
node "$a/copy.mjs" probe-direct full
node "$a/prototypes/orientation.mjs" probe-turns live probe-safe
$template = New-AsterfallTrial -Parts @('template')
Invoke-AsterfallTrial $template {
    node "$a/copy.mjs" probe-template template
    node "$a/prototypes/instances.mjs" probe-sources grouped
    node "$a/prototypes/instances.mjs" probe-islands islands
    node "$a/prototypes/instances.mjs" probe-plan planned
}
node "$a/atlas.mjs" probe-sources probe-proof-sources
node "$a/atlas.mjs" probe-islands probe-proof-islands
node "$a/atlas.mjs" probe-plan probe-proof-plan
```

`mixed` betreibt ein zweites Tickbridge über den JS-Server im eingeschränkten Attach-Modus. Die Konfiguration erlaubt einen lokalen Laborspieler ohne Befehle und ohne Bauzugriff. Vor der Übernahme in die vorab benannten Dateien prüft das Skript die empfangenen Modelle. `full` verwendet die 123 Modellteile je Tor. `template` verwendet den getrennten Rust-Versuch mit einem unveränderlichen Quellmodell und frischer Aufnahme des Zielorts. Das Programm zählt jeweils die benötigten Modell-, Übertragungs-, Bau- und Vergleichsaufrufe. Die absichtlich falschen Entwürfe und die vollständige unabhängige Nachmessung stehen außerhalb dieses Vergleichs.

Bei `grouped`, `islands` und `planned` werden dieselben zwölf Dateien freigegeben. Die Reihenfolge der Vorlagen und der Ortswechsel unterscheidet sich. Bei `planned` berechnet [der kleine Versuchsplaner](prototypes/schedule.mjs) eine Folge mit möglichst wenigen Nachladungen und Ortswechseln für die vier Häfen. Bei `STALE_REGION` ist nur das versuchte Modellieren fehlgeschlagen. Das Skript lädt die Datei erneut und überprüft das Ziel vor dem Bauen. In den letzten drei Schritten prüft der unveränderte Release je alle 2.588.119 Zellen. Die Dateien unter `probe-turns` enthalten die Messung der einzelnen Blockzustände. `--local` anstelle von `live` wertet die bestehende Aufnahme erneut aus.

### Spiel und Kameramessung

```powershell
$combined = New-AsterfallTrial -Parts @('codec','panel','edge','steps')
Invoke-AsterfallTrial $combined {
    node "$a/auxiliary.mjs" probe-cleared candidate
    node "$a/ascent.mjs" probe-final probe-after candidate
    node "$a/duel.mjs" probe-duel --probe
    node "$a/eight.mjs" probe-compact probe-final --compact
    node "$a/eight.mjs" probe-detail probe-final
    node "$a/eight.mjs" probe-siege probe-final --compact --siege
    node "$a/charge.mjs" probe-tnt
    node "$a/maintenance.mjs" probe-axe guard
    node "$a/stability.mjs" probe-grass 4
    node "$a/endurance.mjs" probe-time probe-final
    node "$a/playwalk.mjs" probe-final probe-walk
    node "$a/visual/fusion.mjs" probe-map probe-walk probe-fusion
    node "$a/prototypes/panel.mjs" probe-panel probe-map probe-fusion
    node "$a/prototypes/lensbench.mjs" probe-lens probe-map probe-fusion 10
    node "$a/prototypes/lensbench.mjs" probe-warm probe-map probe-fusion 10 --resident
    node verify.mjs --native
    node test/native-stdio.mjs --schemas
}
node "$a/atlas.mjs" probe-final probe-aftergame
```

Die letzte Zeile läuft nach Rückkehr zum unveränderten Release. Die Rücklesung muss für die gesamte Arena einschließlich der Luft denselben Hash wie der ursprüngliche Durchlauf `probe-map` ergeben.

Der Zeitversuch dauert eine ganze 16-Minuten-Partie zuzüglich Rücksetzung, zweiter Rückkehrprobe und Serverstart. Für den Offline-Bericht reichen die spätere Achterpartie auf der Spielkarte, `playwalk`, `fusion` und die beiden Kamera-Zeitreihen. Bei der Messung keine weiteren Lasttests gleichzeitig starten.

Der ursprüngliche Zweikampf mit Impulsprotokoll und die getrennten Detailvergleiche liefen auf `codec` allein. Für diese engere Variante `New-AsterfallTrial -Parts @('codec')` wählen. Der ursprüngliche reduzierte Treppenversuch und erste Aufstieg liefen auf `steps` allein. Der isolierte Kantenfehler braucht `panel` ohne `edge`, einen mit derselben Version erzeugten Blick und eine gleich erzeugte Montage. Dann bei `panel.mjs` als letztes Argument `--edge` ergänzen. Erwartet werden zwei isolierte abweichende Pixel. Korrigierter und unkorrigierter Strahlverfolger unterscheiden sich auch in der Schattierung einzelner Pixel.

### Sichtbarkeit, Formdaten und reale Materialvarianten

```powershell
$sight = New-AsterfallTrial -Parts @('codec','panel','edge','steps','sight')
Invoke-AsterfallTrial $sight {
    node "$a/prototypes/sight.mjs" probe-sight probe-map probe-fusion
    node "$a/prototypes/pendant.mjs" probe-coarse probe-layers
}
$fine = New-AsterfallTrial -Parts @('codec','panel','edge','steps','sight','fine')
Invoke-AsterfallTrial $fine {
    node "$a/prototypes/pendant.mjs" probe-fine probe-layers
    node "$a/ascent.mjs" probe-final probe-stairs candidate
    node verify.mjs --native
    node test/native-stdio.mjs --schemas
}
```

Der letzte Bau generiert die Tabellen ausschließlich in der Versuchskopie. `shape-diff.json` vergleicht die Formen als geometrische Koordinaten. Die Koi-Varianten brauchen die fertige, spielfreie Welt aus `layers.mjs`. Das Skript kontrolliert vor und nach dem Versuch den Originalzustand.

### Nachträgliche Revision, Konflikt und echte Interaktion

```powershell
$revise = New-AsterfallTrial -Parts @('revise')
Invoke-AsterfallTrial $revise {
    node "$a/prototypes/revise.mjs" probe-owned
}
$checked = New-AsterfallTrial -Parts @('revise','digest')
Invoke-AsterfallTrial $checked {
    node "$a/prototypes/revise.mjs" probe-cross --check
    node "$a/prototypes/revise.mjs" probe-hash --compact
    node "$a/prototypes/revise.mjs" probe-draft --draft
    node "$a/prototypes/revise.mjs" probe-resume --resume
    node "$a/atlas.mjs" probe-resume probe-restored
}
$aim = New-AsterfallTrial -Parts @('aim')
Invoke-AsterfallTrial $aim {
    node "$a/counter.mjs" probe-aim aim
}
```

Bei den Revisionen müssen der Laborserver und das Rust-Programm zueinander passen. `revise.mjs` kompiliert das angepasste Studio aus dem isolierten Testbau für genau den neu angelegten Lauf. Es hinterlegt die eigene Freigabe und die zugehörigen Prüfwerte vor dem Start. `--check` prüft jeden Unterschied auf beiden Wegen. `--compact` verwendet den Prüfwert und Live-Entwürfe. `--draft` stellt zusätzlich genau einen temporären, aus Sicht des MCP nur lesbaren Dateinamen bereit. `--resume` unterbricht einen Teilbau und überprüft das Verhalten bei einer fremden Einfügung. Das Test-Studio gehört niemals in das Spielpaket.

## Interaktiver Offline-Bericht

Die Rücklesungen `probe-safe`, `probe-map` und `probe-map-old` sowie die ursprünglichen Sichtversuche `probe-fusion`, `probe-lens`, `probe-warm`, `probe-walk` und `probe-fine` weiterverwenden. Für die Brücken den Achterlauf auf der korrigierten Spielkarte durchführen. Die zweite Rücklesung prüft die gesamte zurückgesetzte Welt. Der Renderer kompiliert die eigene Rust-Datei mit `rustc`. Für die WebP-Kodierung der RGB-Daten wird zusätzlich `ffmpeg` mit `libwebp` im Suchpfad benötigt.

```powershell
$env:ASTERFALL_DESIGN = 'play'
node "$a/map.mjs"
Invoke-AsterfallTrial $combined {
    node "$a/eight.mjs" probe-play-siege probe-play --compact --siege
}
node "$a/atlas.mjs" probe-play probe-play-reset
node "$a/visual/orbit.mjs" probe-safe
node "$a/visual/plates.mjs" probe-safe final
node "$a/visual/dossier.mjs" probe-safe probe-map-old probe-play-siege probe-fusion probe-lens probe-walk probe-warm probe-fine probe-map
```

`dist/Asterfall.html` ist eine einzelne Datei, die alle Daten und Bilder lokal enthält. Die optionale Browserprüfung `node "$a/visual/check.mjs"` verwendet ein externes `playwright-core` und Edge im Offline-Modus mit und ohne WebGL. `PLAYWRIGHT_CORE` kann auf das installierte Modul zeigen. `ASTERFALL_BROWSER` wählt bei Bedarf einen anderen installierten Chromium-Kanal. Die Browserprüfung ist für das Spiel entbehrlich.

## Auswertung und Fehlersuche

Unter `runtime/asterfall/<Kennung>/` stehen die privaten Berichte. `calls.jsonl` enthält Aufrufnummer, Phase, Werkzeug, Dauer in Mikrosekunden, Größen, Effekt und gegebenenfalls den Fehler. `audit.json` enthält den Verlauf des jeweiligen Versuchs. Die Rücklesung erzeugt `proof.json`. `session.json` bindet die Messungen an die verwendete Programmdatei. Bei einem Abbruch zuerst die erste fehlerhafte Phase und deren Status prüfen. Ein gesendeter Auftrag mit unklarem Ausgang wird nicht unbesehen wiederholt.

| Erster Befund der Messreihe | Fokussierter Versuch | Primärer Ort |
| --- | --- | --- |
| Zweiter Leser sieht 2.853 von 3.431 Änderungen | `node "$a/recover.mjs" probe-final koi3` für die betroffene Baukennung | `probe-final-readback/readback.json` |
| Inventar nach Leerung unsynchronisiert | `node "$a/auxiliary.mjs" probe-slots baseline` | `probe-slots/audit.json` |
| Verbindung bricht beim Überqueren ab | `node "$a/duel.mjs" probe-break --probe` im Ausgangsstand | `probe-break/status-bridge18.json`, sofern diese Phase zuerst scheitert |
| Exakte Wartebedingung bei fortlaufender Eisenausgabe | `node "$a/counter.mjs" probe-quantity baseline --exact` | `probe-quantity/gather.json`. Der Zeitpunkt ist laufabhängig. |
| Torbogen um sechs und zwei Blöcke verschoben | `node "$a/copy.mjs" probe-js mixed` | `probe-js/audit.json` unter `copy` |
| Verdrängte Vorlagen beim Bau Hafen für Hafen | `instances.mjs` im Modus `islands` mit dem Vorlagenversuch | `probe-islands/audit.json` und `calls.jsonl` |
| Unterbrochene Revision mit fremder Zelle | `revise.mjs` mit `--resume` und geprüftem Testprogramm | `probe-resume/audit.json` |

Die Stichprobe am Rand, mehrere frühere Spielfehler und die Grasumwandlung stammen aus Zwischenständen. Korrigierte Spiellogik und Wartebedingungen beseitigen einen Teil davon. Laufzeiten, Parallelreihenfolge und einzelne Timingfehler sind nicht deterministisch. [evidence.mjs](evidence.mjs) ist der Extraktor für die **ursprünglich benannten** privaten Messreihen, einschließlich dieser Zwischenstände. Er ist kein Pflichtschritt einer neuen Kampagne. `--save` ersetzt die kuratierten JSON-Dateien. Die unveränderten Kennzahlen prüft man mit `check.mjs`. Keine Rohlogs, Welten, Manifeste, Zugangsdaten, lokalen Programmpfade oder Zustimmungsdateien weitergeben.
