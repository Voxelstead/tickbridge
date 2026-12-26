# Dependencies and sources

The [review of the four lockfiles](docs/dependencies.md) includes native and JS packages, sources and declared licenses. The Rust executable embeds generated packet numbers, registry names, block state data and display metadata from [the generator](tools/native-data.mjs). See [design and provenance](docs/redesign.md) and [fixture pins](fixtures.json). The [geometry probe](tools/OutlineProbe.java) obtains numeric shape, support, light and physics information from local version-matched servers. Client textures, mapping files and server binaries are excluded. Review upstream terms before redistributing generated data or binary builds.

Native preview geometry uses compact state boxes derived from [PrismarineJS minecraft-data](https://github.com/PrismarineJS/minecraft-data) through the two locked Node data packages, including the fork below. Their package metadata names Romain Beaumont and declares MIT. The [data project's license note](https://github.com/PrismarineJS/minecraft-data#license) discusses earlier data sources. The generator verifies state mappings and derives simplified connections for walls and fences. No game textures or client models are embedded.

## Minecraft and Paper

The Java servers, their libraries, and all generated worlds stay on your machine. The `prepare` command downloads the server files listed in [profiles.json](profiles.json). The [Minecraft EULA](https://www.minecraft.net/eula) and the terms of each dependency apply.

| Purpose | Source |
| --- | --- |
| Default profile | [Paper 26.3 build 277](https://fill.papermc.io/v3/projects/paper/versions/26.3/builds/277) |
| Compatibility profile | [Paper 26.1.2 build 74](https://fill.papermc.io/v3/projects/paper/versions/26.1.2/builds/74) |
| Why the 26.1 client uses Paper 26.1.2 | [PaperMC discussion of the missing 26.1 build](https://github.com/PaperMC/Paper/issues/13767) and [VitaminMCP test matrix](https://github.com/Backas03/VitaminMCP/blob/master/versions.yaml) |
| Launch options and server observations | [Paper CLI](https://docs.papermc.io/paper/reference/cli-arguments/) and [Plugin Messaging](https://docs.papermc.io/paper/dev/plugin-messaging/) |

## Mineflayer

Profile `261` uses npm packages from the PrismarineJS ecosystem, including [Mineflayer](https://github.com/PrismarineJS/mineflayer) 4.39.1. The [26.1 driver lockfile](drivers/261/package-lock.json) pins the dependency versions.

For profile `263`, Tickbridge uses five compatible forks selected with reference to [Mineflayer PR 4206](https://github.com/PrismarineJS/mineflayer/pull/4206) and [Mindcraft CE PR 7](https://github.com/lantern-eight/mindcraft-ce/pull/7). Tickbridge depends on these packages directly. Each archive URL in [package.json](package.json) points to a specific commit. The [root lockfile](package-lock.json) records the integrity hashes.

| Dependency | Pinned commit |
| --- | --- |
| mineflayer | [lantern-eight/mineflayer · dcb626c165](https://github.com/lantern-eight/mineflayer/tree/dcb626c1657fbee8cd7090a43ddde2ae6c8c2064) |
| minecraft-data | [lantern-eight/node-minecraft-data · 500546874f](https://github.com/lantern-eight/node-minecraft-data/tree/500546874f9ebc3ac1c1a324591c726f34a6ea5f) |
| minecraft-protocol | [lantern-eight/node-minecraft-protocol · 3473413d32](https://github.com/lantern-eight/node-minecraft-protocol/tree/3473413d32ee09af55aa77579000391be3bb9753) |
| prismarine-chunk | [lantern-eight/prismarine-chunk · a96fd70501](https://github.com/lantern-eight/prismarine-chunk/tree/a96fd7050163b5ae3cbce240deab453a03cd3bc2) |
| prismarine-physics | [lantern-eight/prismarine-physics · e641ceb574](https://github.com/lantern-eight/prismarine-physics/tree/e641ceb574e42e8a3cdc8cecbcf2c0d2bf5d729b) |

Other direct dependencies include [mineflayer-pathfinder](https://github.com/PrismarineJS/mineflayer-pathfinder), [vec3](https://github.com/PrismarineJS/node-vec3), [Zod](https://github.com/colinhacks/zod), and the [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk). Tickbridge follows the MCP specifications for [tools](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) and [stdio](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports).

The compact catalog uses [zod-to-json-schema](https://github.com/StefanTerdell/zod-to-json-schema) to generate operation schemas from the same validators used by the server. The [source review](docs/research.md) identifies the design references, pinned revisions, and integration choices behind the test runner and observation code.

## Licenses

Tickbridge uses [Prismarine NBT](https://github.com/PrismarineJS/node-nbt) 2.8.0 for the [Sponge v3 schematic format](https://github.com/SpongePowered/Schematic-Specification/blob/master/versions/schematic-3.md). The [numeric color table](vendor/model2mc/blocks.json) is from [Stink-O/model2mc at c96db77c3b](https://github.com/Stink-O/model2mc/tree/c96db77c3b8a0d78b2bd725dbea72480310e1a40), copyright 2026 Stink-O. Its [MIT license](vendor/model2mc/LICENSE) is included. The table contains 168 numeric material measurements. No Minecraft textures are distributed. Native material estimates and optional [operator profiles](docs/building.md#materials-and-light) are distinguished from that measured set.

See the upstream repositories and installed packages for their licenses and notices. This private repository contains Tickbridge’s source code and dependency references. The project has yet to select a license for public distribution.

## Live verification fixtures

[fixtures.json](fixtures.json) lists the versions, direct artifact URLs where available, SHA-256 values and Java major versions. The [private lab guide](docs/verification.md) describes the local Spigot build and the two library inventories. Server binaries, compiled mods, Minecraft assets, worlds and captures stay in ignored runtime directories.

| Fixture | Source and use |
| --- | --- |
| Java Edition | [Mojang version manifest](https://piston-meta.mojang.com/mc/game/version_manifest_v2.json) for server and client metadata. The 26.4 adapter uses a generated delta between two local data reports. |
| Server distributions | [Paper and Folia](https://papermc.io/downloads), [Purpur](https://purpurmc.org/), [Spigot BuildTools](https://hub.spigotmc.org/jenkins/job/BuildTools/203/) |
| Server platforms | [Fabric](https://fabricmc.net/), [NeoForge](https://neoforged.net/), [Minestom](https://github.com/Minestom/Minestom) and the [Pumpkin Windows release](https://github.com/Pumpkin-MC/Pumpkin/releases/tag/0.3.0%2B26.4-26.70) |
| Regions and routing | [Folia region scheduling](https://docs.papermc.io/paper/dev/folia-support/), [Velocity](https://docs.papermc.io/velocity/player-information-forwarding/) and [ViaVersion](https://github.com/ViaVersion/ViaVersion) |
| Model validation | [Blockbench MCP headless](https://github.com/jasonjgardner/blockbench-mcp-plugin/tree/97a8a80d3a37bf95c5e136d93d2c7da399fff753) and [Bun](https://github.com/oven-sh/bun) are optional and installed in their own directory. |
| Pack archives and pixel checks | [fflate](https://github.com/101arrowz/fflate) and [pngjs](https://github.com/pngjs/pngjs) from the [optional lockfile](drivers/blockbench/package-lock.json). The lantern fixture contains original geometry and embedded textures. |
| Workflow execution | [act](https://github.com/nektos/act) can run the manual workflow on a private Windows lab. |

The probe sources in [fixtures](fixtures) compile against the selected local dependencies. Version-specific Java client calls are confined to [the camera fixture](fixtures/client).
