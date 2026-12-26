[Tickbridge](README.md) / [Documentation](docs/README.md) / Changelog

# Changelog

## Unreleased · native 3.0.0 and JS 2.1.0-dev.0

- Added the [standalone Rust server](docs/native.md), offline multiplayer client, per-player worlds, guarded scenarios, Paper lifecycle, independent snapshots and Studio verification.
- Added generated protocol data, native maps, menu inspection, model previews and Sponge v3 geometry exchange. Extended JS compatibility and reduced the cost of selected Paper reads.
- Added [live platform tests](docs/native-verification.md), [paired benchmarks](docs/native-performance.md) against the original 2.0.0 release and a [dependency review](docs/dependencies.md).

- Added [native scene design](docs/building.md) with reusable and persistent parts, curved shapes, versioned outlines, material profiles, route and visibility checks, camera selection and protected edits. Added optional Studio revisions with guarded patches, support checks, independent reads and bounded undo history.
- Updated movement, equipment decoding, hit tests and inventory reconciliation. Added compact multi-player checks, scoped catalogs and workflow guides. See the [field study (DE)](docs/field-study.md) and [replays](docs/native-verification.md).
- Rebuild the native executable and stage fresh labs with the corresponding Studio and Observer versions. Existing worlds and configuration files remain separate. Use the full catalog for ordinary sessions.

## 2.0.0 · 17 December 2026

[Upgrade from 1.x](docs/getting-started.md#upgrade-from-1x) · [Compatibility](docs/compatibility.md) · [Acceptance plan](ROADMAP.md)

### Test the same behavior on more servers

- Connect a player without a server plugin using `--attach`. The agent can inspect its grants and connection state separately. The operator retains control of the server.
- Run the same checks against 15 direct Vanilla targets. Separate groups cover Paper, Purpur, Spigot, modded servers, proxies, Folia and native Pumpkin startup. [Check the exact scope](docs/compatibility.md#other-builds-and-routes).
- Use `node verify.mjs --changed <base-sha> --plan` to see which tests a patch affects. Run without `--plan` to build and execute them. A failed matrix row includes a command to repeat that target.

### Verify what happened in the game

- `mc_purchase` reconciles a LabShop order after a lost response. The two-player test checks the buyer, the witness and the persisted order after a normal restart.
- Actions report evidence separately from the tool response. Event gaps return a fresh state. A respawn, reconnect, dimension change or backend transfer invalidates old observations.
- The optional `mc_pack` integration builds two Java pack formats from one Blockbench model. The lab checks the active hashes and the pixels of the held items on real clients. [See the visual test](docs/verification.md#resource-packs-and-client-evidence).

### Performance and compatibility

The default 26.3 lab retains the existing MCP tools and adds `mc_purchase`. The [API audit](tools/api-audit.mjs) checked the original tool schemas, resource URIs, prompts and status fields across eight launch configurations.

In the matched local Paper 26.3 comparison, p95 time to observed movement fell from **414.26 to 359.18 ms**. No incorrect successes were observed. The renderer now runs in a bounded worker. Local render requests took longer, average peak MCP memory rose by 28.83 MiB and reply volume increased by 5.9%. [Review the measurements](docs/performance.md).

### Known limits

- The 26.4 adapter covers observation and movement on local offline sessions. Pumpkin coverage is startup and ping.
- The raw Windows timer remained around 16 ms at p95, above the 10 ms guideline. Dispatch of ready work stayed below 1.3 ms locally with rendering.
- Vanilla 1.20.4 shutdown and the Windows 26.3 client required [targeted follow-up checks](docs/compatibility.md#how-to-read-the-results). The initial failures remain in the verification index.
- `mc_view` provides a schematic rendering. The real-client capture fixture checks resource packs. A general [agent screenshot tool](docs/screenshot-plan.md) remains a proposal.
