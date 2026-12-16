# Fehlerdiagnose

## Start und Installation

| Meldung | Prüfung |
| --- | --- |
| `JDK_25_REQUIRED` oder `ENOENT` für javac | `JAVA_HOME` muss auf ein JDK 25 zeigen. Auch der vom MCP-Client gestartete Prozess benötigt diese Variable |
| `MISSING_DRIVER` oder `DRIVER_MISMATCH` | Im Projektstamm und in `drivers/261` jeweils `npm ci --ignore-scripts` ausführen. `node cli.mjs doctor --profile 261` prüft die zweite Installation |
| `NOT_PREPARED` | Nach Zustimmung zur EULA das ausgewählte Profil mit `prepare` einrichten. Nach Änderungen des Java-Codes `build` ausführen |
| `PROFILE_BUSY` | Den laufenden Server mit `mc_lab stop` oder im CLI-Fenster mit Enter beenden. `runtime/paper<ID>/owner.lock` enthält die Prozess-ID. Erst nach Prüfung, dass weder der Launcher noch seine Java-Instanz laufen, eine verwaiste Sperrdatei umbenennen |
| `HASH_MISMATCH` | Quelle und Prüfsumme der genannten Datei vergleichen. Bei einem beabsichtigten Plugin-Update den neuen Build prüfen, die lokale Konfiguration aktualisieren und den MCP-Prozess neu starten |
| `START_FAILED`, `START_TIMEOUT` | Belegung des Ports, Arbeitsspeicher, Internetzugang beim ersten Start und `runtime/paper<ID>/logs/latest.log` prüfen |
| `PLUGIN_NOT_ENABLED` | Mit `mc_logs` nach `Inactive plugins`, `ERROR` und dem Plugin-Namen suchen. Name im Manifest, API-Version und Abhängigkeiten prüfen |
| `WRONG_PROTOCOL` oder `WRONG_TEST_SERVER` | Zieladresse und Versionsprofil vergleichen. Ein anderer Prozess oder ein Proxy kann auf dem Port antworten |
| `OBSERVER_UNAVAILABLE` | Version des Observer-Plugins, erlaubten Spielernamen, Berechtigung und Freigabe des Plugin-Kanals prüfen |

Die standardmäßigen Laborports sind 45263 und 45261. Der erste Start kann länger dauern, wenn Paper weitere Dateien lädt. Für MCP-Werkzeuge mit einem Serverstart empfiehlt sich ein Timeout von mindestens 180 Sekunden. Bei mehreren langen Aktionen in einem Szenario die Frist entsprechend verlängern.

## Laufende Tests

Bei `STALE_VIEW` zuerst `mc_observe` erneut lesen. Vergewissere dich anhand von Slot und Artikel, dass das Menü noch zur geplanten Aktion passt. Bei `CONDITION_TIMEOUT` enthält `detail.actual` den zuletzt gesehenen Wert. Vergleiche ihn mit `mc_inspect` und den Ereignissen nach der ursprünglichen Marke. Bei `NOT_ALLOWED` prüfe die in `mc_status` sichtbaren Freigaben.

Die Ausgabe von `npm start` ist für das npm-Terminal gedacht. In einer MCP-Konfiguration startet `node` die Datei `server.mjs` direkt, damit nur JSON-RPC über stdout läuft. Ein Server ohne Terminalausgabe wartet auf die Initialisierung durch den Client.

## Reproduzierbarkeit

`node test/live.mjs 263` und `node test/project.mjs 263` legen nach Erfolg kompakte Berichte unter `runtime/proof-263.json` und `runtime/project-263.json` ab. Für 26.1.2 ersetze `263` durch `261`. Die Projektprüfung lädt die Beispiel-JAR über den normalen Projektmodus, öffnet den Shop per erlaubtem Befehl und verwendet allgemeine GUI-Aktionen.

Jeder neue Lauf belegt Speicherplatz unter `runtime/paper<ID>/runs/`. Sichere benötigte Welten und entferne nur eigene abgeschlossene Testläufe bei gestopptem Server. Bei einem plötzlichen Prozessabbruch zuerst den Status der Java-Instanz prüfen.
