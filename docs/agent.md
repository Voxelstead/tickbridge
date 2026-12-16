# Arbeiten mit Tickbridge

## Architektur

Ein stdio-Prozess verwaltet ein Versionsprofil, seine Spieler und optional eine eigene Paper-Instanz. Die Mineflayer-Verbindungen bleiben über Werkzeugaufrufe hinweg bestehen. Ein Agent kann dadurch beobachten, handeln, auf eine Bedingung warten und seine Vermutung mit einer Servermessung überprüfen.

| Baustein | Aufgabe |
| --- | --- |
| [server.mjs](../server.mjs) | MCP-Werkzeuge, Ressource `tickbridge://status` und Prompt `verify-plugin` |
| [config.mjs](../src/config.mjs) | Auswahl von Treiber, Zielen, Spielerkonten, Plugins und Rechten |
| [paper.mjs](../src/paper.mjs) | Prüfsummen, lokale Startparameter, getrennte Welten, Bereitschaft und Stopp |
| [player.mjs](../src/player.mjs) | Spielerzustand, Sitzung, Menüreferenzen, Ereignisse und Vergleich mit Paper |
| [actions.mjs](../src/actions.mjs) | Interaktionen, Laufen, Pfadsuche, Crafting und Bedingungen |
| [scenario.mjs](../src/scenario.mjs) | Geordnete Tests mit mehreren Spielern und Fehlerbericht je Schritt |
| [AgentObserver](../plugins/Observer/Observer.java) | Beobachtungen auf dem Paper-Thread über den Kanal `agentlab:inspect` |
| [LabShop](../plugins/LabShop/LabShop.java) | Beispiel für GUI-Käufe, Inventaränderungen und persistentes Guthaben |

## Werkzeuge

Verwende `tools/list` für die vollständigen JSON-Schemata. Alle schreibenden Werkzeuge verlangen eine `requestId`. Die Schreibweise eines Spielernamens muss exakt mit `mc_status.players` übereinstimmen.

| Werkzeug | Verwendung |
| --- | --- |
| `mc_status` | Profil, Rechte, Befehle, Spieler, Ausgabe des Laborstarts und verbleibende Anfragekapazität lesen |
| `mc_lab` | Nur im Labor. `start` öffnet den aktuellen Lauf, `stop` beendet ihn, `restart` behält Welt und Plugin-Daten, `fresh` legt einen neuen Lauf an |
| `mc_logs` | Im Labor bis zu 64 Zeilen über `level`, `contains` und optional `cursor` auswählen |
| `mc_session` | `join` verbindet den Spieler, `leave` trennt ihn |
| `mc_observe` | Position, Lebenspunkte, Inventar, Cursor, Menü, Seitenleiste und Ereignismarke lesen |
| `mc_inspect` | Sofern aktiviert, Paper nach Spielerzustand, Plugin-Versionen, TPS, MSPT, Ereignissen und optional einem Block fragen |
| `mc_scan` | `surroundings`, `entities`, `block` mit `at` oder `blocks` mit `match` in den geladenen Chunks |
| `mc_registry` | Namen in `items`, `blocks` oder `entities` nach `query` durchsuchen |
| `mc_act` | Genau eine Aktion ausführen und Zustand sowie vorherige Ereignismarke erhalten |
| `mc_wait` | Bis zur Bedingung oder Frist warten. Eine Abweichung enthält Soll- und Istwert |
| `mc_events` | Ereignisse nach `session` und `after` lesen. Für die nächste Seite `after` auf `cursor` setzen |
| `mc_trace` | Letzte Aktionen, Fehlercodes und Verweise auf die zugehörigen Ereignisnummern |
| `mc_cancel` | Laufende Aktion oder Szenario abbrechen. Bei einem Aktionsabbruch gegebenenfalls neu verbinden |
| `mc_scenario` | 1 bis 24 geordnete Schritte vorab auf Zugriffsrechte prüfen und bis zum ersten Fehler ausführen |

Die Anmeldung und das Lesen von Daten über `mc_inspect` benutzen die bestehende Spielerverbindung. Bei `--target` entfallen `mc_lab` und `mc_logs`. Ohne Observer entfällt auch `mc_inspect`.

## Aktionen und Grenzen

`mc_act` erwartet `player`, `requestId` und ein Objekt `action`. Namen aus der Registry stehen ohne `minecraft:` in den Eingaben. Koordinaten sind absolute ganze Zahlen in der Reihenfolge `[x,y,z]`.

| Berechtigung | Aktionen | Details |
| --- | --- | --- |
| `move` | `look`, `jump`, `walk`, `goto` | Laufen für 50 bis 3000 ms. Ziel maximal 48 Blöcke entfernt. Radius 0 verlangt den Zielblock. Die Pfadsuche darf keine Blöcke abbauen oder als Gerüst setzen |
| `inventory` | `equip`, `click`, `close` | Zum Klick gehören die letzte `ref`, der Slot und `expected`. Links, rechts und Umschalt-Links sind möglich |
| `build` | `place`, `dig` | Ein leerer Zielblock mit Auflage oder ein erwarteter Block in Reichweite. `against` nennt die Richtung des Nachbarblocks. Voreinstellung ist `down` |
| `craft` | `craft` | `item` und 1 bis 8 Herstellungsvorgänge. `table` bezeichnet eine erreichbare Werkbank |
| `interact` | `activate`, `interact` | Erwarteter Block an `at` oder erwartete Entität mit `entityId`. Interaktionen können GUIs öffnen |
| `chat` | `chat` | Einzelne Textzeile ohne führenden Schrägstrich |
| `commands` | `command` | Nur der exakte Befehl aus der Betreiberkonfiguration, einschließlich aller Argumente |
| Testshop | `home`, `shop`, `buy`, `balance` | Nur im aktivierten Laborbeispiel. `offer` ist `regular` oder `last`. Der begrenzte Artikel steht pro Welt einmal bereit |

Ein erfolgreich versendeter Befehl sagt nichts darüber aus, ob ihn das Plugin akzeptiert hat. Prüfe jede relevante Wirkung. Ein Beispiel für eine allgemeine GUI-Interaktion steht in [test/project.mjs](../test/project.mjs).

## Verlässliche Tests

1. Lies `mc_status` und entscheide, welcher Zustand für den Test erforderlich ist. Ein neuer MCP-Prozess startet im Labor mit einer neuen Laufkennung.
2. Nutze `mc_observe.marker` als Ausgangspunkt für spätere Ereignisse. Alternativ enthält `mc_act.before` die Marke unmittelbar vor der Aktion.
3. Prüfe mit `mc_wait` eine Bedingung vom Typ `position`, `block`, `inventory`, `menu`, `closed`, `message` oder `event`. Für die beiden letzten Typen sind die Felder `session` und `after` erforderlich. So zählt eine frühere Nachricht nicht erneut.
4. Überprüfe bei Bedarf den Server über `paper_block` oder `paper_inventory` als Bedingung. `mc_inspect` vergleicht außerdem Position, Itemmengen und einen optionalen Block. Ein Unterschied unmittelbar nach einem Klick kann durch Paketlaufzeiten entstehen. Bei einem Konflikt beide Seiten erneut lesen.
5. Bei fehlgeschlagenen Schritten enthält `STEP_FAILED` unter `detail` den nullbasierten Index, den Spieler, den Grund und die fertigen Schritte. Frühere Änderungen bleiben bestehen.

Eine Menüreferenz enthält Sitzung und Revision. Öffnen, Schließen und Slot-Updates können die Referenz ungültig machen. In einem Szenario verweist `"$menu"` auf die zuletzt erfasste Ansicht des jeweiligen Spielers. Verwende nach einem eigenen Öffnungsbefehl eine ausdrückliche `menu`-Bedingung.

Das Labor erlaubt gleichzeitig je eine Änderung pro Spieler. Ein Szenario reserviert alle beteiligten Spieler. Für echte Parallelität sende separate `mc_act`-Anfragen für getrennte Spieler wie im [Konkurrenztest](../test/live.mjs). Der Server serialisiert den Kauf über seinen Hauptthread.

## Wiederholungen und Beobachtungsgrenzen

- Pro MCP-Prozess werden bis zu 1024 Schreibanfragen mit Ergebnis oder Fehler gespeichert. Derselbe Schlüssel und dieselben validierten Parameter liefern das ursprüngliche Ergebnis. Geänderte Argumente ergeben `REQUEST_CONFLICT`. Nach einem Prozessneustart gibt es keinen Wiederholungsschutz über diese Grenze hinweg.
- Das Ereignisprotokoll hält 256 Einträge je Verbindung, das Serverprotokoll 600 Zeilen, die Aktionsspur 100 Einträge je Spieler. Bei `TRACE_GAP` oder `STALE_CURSOR` mit einem neuen Schnappschuss beginnen.
- Der Observer meldet höchstens 16 Spielereignisse, aggregiert die Mengen im normalen Lagerinventar und prüft geladene Blöcke in maximal acht Blöcken Entfernung. Ausrüstung und Gegenstände am Mauszeiger gehören nicht zum Lagerinventar.
- `cancelled` bei einem Inventarklick bezeichnet die Unterdrückung des Vanilla-Klicks. Das Shop-Plugin kann die Transaktion trotzdem ausführen. Maßgeblich sind die anschließenden Bestands- und Guthabenänderungen.
- Bei `TIMEOUT_UNKNOWN_OUTCOME` oder `CANCELLED` zuerst neu verbinden und die Wirkung prüfen. Eine Trennung kann einen bereits verarbeiteten Klick nicht rückgängig machen.
