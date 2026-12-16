# Tickbridge

**voxelstead · Minecraft Java, Mineflayer und das Model Context Protocol**

Tickbridge gibt einem KI-Agenten zwei Perspektiven auf denselben Spielzug. Mineflayer meldet, was der Spieler sieht. Ein kleines Paper-Plugin liefert auf Anfrage den Zustand auf dem Server. So kann der Agent zum Beispiel einen Shop öffnen, einen Slot anklicken und feststellen, ob der Kauf im Inventar angekommen ist und nach einem Neustart noch besteht.

| Profil | Paper | Mineflayer | Protokoll | Lokaler Port |
| --- | --- | --- | --- | --- |
| `263` · Standard | 26.3 Build 277 | 26.3 mit festgelegten Community-Forks | 777 | 45263 |
| `261` | 26.1.2 Build 74 | 4.39.1 mit Client 26.1 | 775 | 45261 |

Beide Profile sprechen direkt mit Paper. Die [Versionsdatei](profiles.json) enthält die Downloadadressen und SHA-256-Prüfsummen. Der 26.3-Treiber ist ein Community-Port. Die [Quellen und Abhängigkeiten](THIRD_PARTY.md) beschreiben die Herkunft.

## Lokaler Start

Erforderlich sind Node.js 24 mit npm und ein JDK 25 mit `java`, `javac` und `jar`. Setze `JAVA_HOME` auf das JDK. Starte die folgenden Befehle im Projektverzeichnis. Unter Windows kannst du `npm.cmd` verwenden.

```sh
npm ci --ignore-scripts --no-audit --no-fund
cd drivers/261
npm ci --ignore-scripts --no-audit --no-fund
cd ../..
npm test
node cli.mjs doctor --profile 263
```

Der Test prüft beide Treiber. Für den reinen 26.3-Betrieb genügt die erste Installation. `doctor` meldet vor der Ersteinrichtung `prepared: false`.

Lies die [Minecraft-EULA](https://www.minecraft.net/eula). Benutze `--accept-eula` nur, wenn du ihr für deinen lokalen Server zustimmst. `prepare` lädt die festgelegten JARs, verifiziert sie, startet Paper einmal für die Bibliotheken, stoppt es und kompiliert die Plugins. Der erste Start benötigt Internetzugang.

```sh
node cli.mjs prepare --profile 263 --accept-eula
node test/live.mjs 263
node test/project.mjs 263
```

Für das zweite Profil wiederhole die drei Befehle mit `261`. Bei Änderungen am Java-Code der mitgelieferten Plugins genügt nach dem Stoppen `node cli.mjs build --profile 263`. Der Server bindet lokal an `127.0.0.1`. Halte den Port privat und verwende für Tests eigene, isolierte Daten.

## Mit einem Agenten verbinden

Starte `server.mjs` als stdio-MCP-Server. Ersetze den Beispielpfad in [examples/mcp.json](examples/mcp.json) durch den absoluten Pfad deiner Installation. In Clients mit TOML-Konfiguration sieht der Eintrag beispielsweise so aus.

```toml
[mcp_servers.tickbridge]
command = "node"
args = ["C:/dev/tickbridge/server.mjs", "--profile", "263"]
tool_timeout_sec = 180

[mcp_servers.tickbridge.env]
JAVA_HOME = "C:/Program Files/Java/jdk-25"
```

Der Agent erhält den Status mit `mc_status`. Zum Einstieg kannst du ihm diesen Auftrag geben.

> Starte mit mc_lab und fresh eine neue lokale Testwelt. Lass LabAlice beitreten. Notiere den Inventarstand. Kaufe im Testshop einmal vier Bretter. Prüfe erst das Spielerinventar und anschließend den Paper-Zustand. Starte denselben Lauf neu, verbinde LabAlice erneut und kontrolliere das Guthaben. Zeige mir bei Abweichungen die passenden Ereignisse. Beende danach den lokalen Server.

### Ein Kauf als reproduzierbarer Test

| Schritt | Werkzeug | Argumente |
| --- | --- | --- |
| 1 | `mc_lab` | `{"op":"fresh","requestId":"run-1"}` |
| 2 | `mc_session` | `{"player":"LabAlice","op":"join","requestId":"join-1"}` |
| 3 | `mc_scenario` | [Vollständiges Szenario für 26.3](examples/purchase.json) |
| 4 | `mc_inspect` | `{"player":"LabAlice"}` |
| 5 | `mc_lab` | `{"op":"stop","requestId":"stop-1"}` |

Im frischen 26.3-Lauf erwartet der Test vier `poplar_planks`. Das Guthaben fällt von 100 auf 80. Im Profil `261` heißt der Artikel `oak_planks`. Wiederhole eine Anfrage bei einer verlorenen Antwort mit derselben `requestId`. Verwende für einen neuen Versuch eine neue ID.

## Eigene Plugins entwickeln

1. Baue dein Plugin in seinem Projekt mit Maven oder Gradle. Kopiere die geprüfte JAR zum Beispiel nach `local/`. Ermittle ihre Prüfsumme mit `Get-FileHash -Algorithm SHA256 .\local\Example.jar` oder `sha256sum local/Example.jar`.
2. Kopiere [examples/project.json](examples/project.json) nach `examples/project.local.json`. Trage den Plugin-Namen aus dem Manifest, den relativen JAR-Pfad, den Hash in Kleinbuchstaben und die erlaubten Spielbefehle ein.
3. Ergänze die Serverargumente um `"--project", "C:/dev/tickbridge/examples/project.local.json"`. Verbinde den MCP-Client erneut. Starte `mc_lab` mit `fresh`.
4. Überprüfe `mc_inspect.plugins` und die Startmeldungen über `mc_logs`. Löse den Befehl als Spieler aus, warte auf das Menü und prüfe die Wirkung über `mc_scenario`. [Das Beispiel mit einem separat geladenen Plugin](test/project.mjs) zeigt diese Schritte in Code.
5. Baue bei jeder Änderung die JAR neu, aktualisiere die Prüfsumme und starte einen neuen MCP-Prozess. `restart` öffnet dieselbe Testwelt mit den bereits bereitgestellten JARs.

Der Coding-Agent bearbeitet und kompiliert den Projektcode in seinem normalen Arbeitsverzeichnis. Tickbridge führt die Spieltests durch und liefert Beobachtungen für die nächste Änderung. Über MCP stehen weder eine Shell noch beliebige Datei- oder Konsolenbefehle zur Verfügung.

## Mit einem laufenden Server verbinden

Nutze `node server.mjs --profile 263 --target examples/target.json` für einen eigenen, bereits gestarteten Server. Die [Beispielkonfiguration](examples/target.json) erlaubt Beobachtung mit einem Testspieler an `127.0.0.1:25565`. Weitere Rechte vergibst du einzeln. Für externe Ziele ist eine Microsoft-Anmeldung vorgesehen. Die automatisierten Tests decken den lokalen Offline-Modus ab.

## Weiterführende Informationen

- [Werkzeuge, Ereignisse und Grenzen](docs/agent.md)
- [Sicherheitsmodell und Betriebsmodi](SECURITY.md)
- [Fehlerdiagnose](docs/troubleshooting.md)
- [Abhängigkeiten und Quellen](THIRD_PARTY.md)

Die lokalen Welten und Plugins liegen unter `runtime/`. Getrennte Läufe erzeugen getrennte Weltordner. Die GitHub-Prüfung lässt sich manuell oder bei Pull Requests starten und benötigt keine EULA-Zustimmung. Echte Paper-Tests laufen lokal.

Unabhängiges Projekt von voxelstead. Es besteht keine Verbindung zu Mojang oder Microsoft.
