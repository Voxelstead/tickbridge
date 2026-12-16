# Quellen und Abhängigkeiten

## Minecraft und Paper

Die Java-Server, ihre Bibliotheken und alle erzeugten Welten bleiben lokal. `prepare` lädt die in [profiles.json](profiles.json) bezeichneten Serverdateien. Es gelten die [Minecraft-EULA](https://www.minecraft.net/eula) und die jeweiligen Bedingungen der Abhängigkeiten.

| Zweck | Quelle |
| --- | --- |
| Standardprofil | [Paper 26.3 Build 277](https://fill.papermc.io/v3/projects/paper/versions/26.3/builds/277) |
| Vergleichsprofil | [Paper 26.1.2 Build 74](https://fill.papermc.io/v3/projects/paper/versions/26.1.2/builds/74) |
| Auswahl von 26.1.2 für den Client 26.1 | [PaperMC-Diskussion zum fehlenden 26.1-Build](https://github.com/PaperMC/Paper/issues/13767) und [VitaminMCP-Testmatrix](https://github.com/Backas03/VitaminMCP/blob/master/versions.yaml) |
| Startparameter und Beobachtung | [Paper-CLI](https://docs.papermc.io/paper/reference/cli-arguments/) und [Plugin Messaging](https://docs.papermc.io/paper/dev/plugin-messaging/) |

## Mineflayer

Das Profil `261` verwendet die npm-Pakete des PrismarineJS-Ökosystems, darunter [Mineflayer](https://github.com/PrismarineJS/mineflayer) 4.39.1. Die Abhängigkeiten sind in [drivers/261/package-lock.json](drivers/261/package-lock.json) festgelegt.

Für `263` orientiert sich die Auswahl der zusammengehörigen Forks an [Mineflayer PR 4206](https://github.com/PrismarineJS/mineflayer/pull/4206) und [Mindcraft CE PR 7](https://github.com/lantern-eight/mindcraft-ce/pull/7). Das Projekt verwendet diese fünf Pakete direkt. Die HTTP-Archive sind in [package.json](package.json) an Commit-IDs gebunden und in [package-lock.json](package-lock.json) mit Integritätswerten hinterlegt.

| Abhängigkeit | Verwendeter Stand |
| --- | --- |
| mineflayer | [lantern-eight/mineflayer · dcb626c165](https://github.com/lantern-eight/mineflayer/tree/dcb626c1657fbee8cd7090a43ddde2ae6c8c2064) |
| minecraft-data | [lantern-eight/node-minecraft-data · 500546874f](https://github.com/lantern-eight/node-minecraft-data/tree/500546874f9ebc3ac1c1a324591c726f34a6ea5f) |
| minecraft-protocol | [lantern-eight/node-minecraft-protocol · 3473413d32](https://github.com/lantern-eight/node-minecraft-protocol/tree/3473413d32ee09af55aa77579000391be3bb9753) |
| prismarine-chunk | [lantern-eight/prismarine-chunk · a96fd70501](https://github.com/lantern-eight/prismarine-chunk/tree/a96fd7050163b5ae3cbce240deab453a03cd3bc2) |
| prismarine-physics | [lantern-eight/prismarine-physics · e641ceb574](https://github.com/lantern-eight/prismarine-physics/tree/e641ceb574e42e8a3cdc8cecbcf2c0d2bf5d729b) |

Weitere direkte Abhängigkeiten sind [mineflayer-pathfinder](https://github.com/PrismarineJS/mineflayer-pathfinder), [vec3](https://github.com/PrismarineJS/node-vec3), [Zod](https://github.com/colinhacks/zod) und das [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk). Die Schnittstelle folgt den MCP-Spezifikationen für [Werkzeuge](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) und [stdio](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports).

Die Lizenzen und Hinweise der verwendeten Pakete befinden sich in ihren Quellprojekten und lokalen Installationen. Das private Repository enthält die eigenen Quellen und die Paketverweise. Für eine Veröffentlichung von Tickbridge wurde noch keine Lizenz festgelegt.
