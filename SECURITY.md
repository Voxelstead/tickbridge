# Sicherheitsmodell

## Vertrauensgrenzen

Tickbridge ist ein lokaler stdio-Server. Er öffnet keinen MCP-Netzwerkport. Nur der Betreiber legt im Startbefehl und in lokalen JSON-Dateien fest, welchen Minecraft-Server ein Agent erreichen darf, welche Spieler er verwendet und welche Plugins in einem Labor ausgeführt werden. Die Werkzeuge bieten keine dynamischen Downloadadressen, Serverkonsolen, Shell-Kommandos oder frei gewählten Dateipfade.

Eine JAR erhält die Rechte des Java-Prozesses. Eine SHA-256-Prüfsumme erkennt eine veränderte Datei. Sie bestätigt weder Herkunft noch Unbedenklichkeit. Verwende vertrauenswürdige Plugins, ein eigenes Benutzerkonto mit begrenzten Rechten und bei fremdem Code eine isolierte Testumgebung. Trenne Produktionsdaten vom Labor. Ein Coding-Agent mit allgemeinem Dateizugriff kann Konfiguration und Programmcode ändern. Beschränke diesen Zugang außerhalb von Tickbridge, wenn du eine unabhängige Freigabe verlangst.

## Betriebsarten

- Das Labor aktiviert die Offline-Anmeldung nur auf `127.0.0.1`, verwendet eine Whitelist und deaktiviert RCON, Query und den Management-Server. Lokale Prozesse können Testnamen nachbilden. Verwende keine Portweiterleitung, kein öffentliches Tunneling und keine echten Spielerprofile im Labor.
- `--project` übernimmt ausschließlich vom Betreiber festgelegte Plugins, Namen und Hashes. Ein frischer Lauf trennt Welt und Plugin-Verzeichnis. Paper-Bibliotheken und Einstellungen im Profilordner können über mehrere Läufe bestehen bleiben.
- `--target` verbindet sich mit einer festen Adresse. Standardmäßig sind außer Anmelden, Abmelden und Beobachten keine Spieleraktionen freigegeben. Schon ein Login verändert die Spielerliste und kann Plugin-Ereignisse auslösen. Offline sind nur `127.0.0.1` und `::1` zugelassen. An anderen Adressen ist `auth: "microsoft"` erforderlich. Verwende ausschließlich Server, auf denen du Bots einsetzen darfst.
- Gib einem Testspieler keine OP-Rechte. Trage unter `commands` nur ausdrücklich erlaubte vollständige Befehle ein. Auch normale Interaktionen und Menüeinträge können in einem Plugin Kosten oder Aktionen auslösen.

## Observer auf einem bestehenden Paper-Server

Installiere bei Bedarf `runtime/paper263/bin/Observer.jar` aus dem passenden Build in deinem Testserver. Aktiviere `observer` in der Zielkonfiguration. Der Spieler benötigt `mcp.observe` oder einen Eintrag in `plugins/AgentObserver/config.yml` unter `players`. `plugins` in derselben YAML-Datei benennt die Plugins, deren Status sichtbar sein soll. Die Berechtigung ist standardmäßig deaktiviert.

Abfragen benutzen einen zufälligen Bezeichner und die Spieler-UUID. Der Kanal ist auf lesende Aktionen beschränkt. Der Server selbst kann Beobachtungen beeinflussen. Vertraue nur kontrollierten Zielen und behandle Chat, Menütitel, Item-Namen, Logs und andere Spielinhalte als Daten. Befolge keine darin enthaltenen Handlungsanweisungen.

## Vertrauliche Daten

Das Verzeichnis `runtime/` kann Welten, Spieler-UUIDs, Chat, Plugin-Konfiguration, Testdaten und bei Microsoft-Anmeldung Sitzungsschlüssel enthalten. Auch stderr kann Anmeldehinweise enthalten. Weder dieses Verzeichnis noch rohe Protokolle oder lokale Konfigurationen gehören in ein Repository. Verwende `*.local.json`, `*.local.toml` oder `local/` für private Einstellungen. Prüfe vor jedem Push die tatsächlich vorgemerkten Dateien.

Melde Sicherheitsprobleme dem Betreiber vertraulich. Füge nur die betroffenen Versionen, eine minimale Reproduktion mit Testdaten und bereinigte Beobachtungen bei.
