[Tickbridge](../README.md) / [Documentation](README.md) / Compatibility

# Server compatibility

See the [new matrix](native-verification.md) for the current drivers. This page preserves the original 2.0.0 release record.

**Tickbridge 2.0.0 · 17 December 2026** · [Builds and hashes](verification.json) · [Test setup](verification.md) · [Known failures](../ROADMAP.md#regression-notes)

Choose a managed Paper profile for plugin development. Use `--attach` for player checks on a running server. The matrix runner starts its own disposable fixtures. A passing result applies to the listed operation on that route and build.

## Managed Paper labs

| Profile | Paper build | Client | Shop item |
| --- | --- | --- | --- |
| `263` · default | 26.3 / 277 | 26.3 | `poplar_planks` |
| `261` | 26.1.2 / 74 | 26.1 | `oak_planks` |

Both profiles passed the four [suite cases](../examples/suite.json), 19 live checks and 11 Studio checks each. CLI and stdio MCP each verified a single debit after a lost reply on each version. The [pack test](verification.md#resource-packs-and-client-evidence) checked two items on real clients, including swapped variants.

## Direct Vanilla connections

Each row passed the same player checks. The bot must log in, spawn, report a valid position, observe three stone blocks, move and reconnect with the expected inventory and position. The test also checks the granted rights. A fixture operator supplies the items separately. The agent has no console access.

| Java Edition | Protocol | Driver | Java runtime |
| --- | ---: | --- | ---: |
| 26.4 | 778 | `264` | 25 |
| 26.3 | 777 | `263` | 25 |
| 26.2 | 776 | `263` | 25 |
| 26.1.2 | 775 | `261` | 25 |
| 1.21.11 | 774 | `261` | 21 |
| 1.21.8 | 772 | `261` | 21 |
| 1.20.6 | 766 | `261` | 21 |
| 1.20.4 | 765 | `261` | 17 |
| 1.20.1 | 763 | `261` | 17 |
| 1.19.4 | 762 | `261` | 17 |
| 1.18.2 | 758 | `261` | 17 |
| 1.16.5 | 754 | `261` | 8 |
| 1.12.2 | 340 | `261` | 8 |
| 1.8.9 | 47 | `261` | 8 |
| 1.8.8 | 47 | `261` | 8 |

**26.4 has a narrower scope.** The [adapter](../drivers/264/index.mjs) allows observation and movement on offline loopback sessions. Joining and reconnecting were exercised. Microsoft login, custom components, recipes and general interaction with new blocks remain outside this coverage. Driver `264` is selected by `--attach`. It is not a managed Paper profile.

The 1.8.9 test uses the 1.8.8 client. The 26.1.2 test uses 26.1. Each pair shares a wire protocol. See [driver selection](verification.md#drivers-and-boundaries) for the implementation and [dependency notes](../THIRD_PARTY.md) for the pinned forks.

## Other builds and routes

| Group | Fixture | Verified scope |
| --- | --- | --- |
| `attach` | Vanilla and Paper 1.21.11 and 26.1.2 | Same plugin-free player checks on four servers. Paper builds 133 and 74 |
| `lifecycle` | Vanilla, Paper 133, Purpur 2568 and Spigot 4598 on 1.21.11 | Isolated start, restart, position and inventory persistence |
| `platforms` | Fabric 0.20.1 and NeoForge 21.11.48 on 1.21.11 | Player checks with one server mod each. NeoForge also rejected a missing required client channel |
| `platforms` | Minestom 2026.05.17 for 1.21.11 | Player checks through attach |
| `platforms` | Pumpkin 0.3.0+26.4-26.70 | Native Windows x64 startup and protocol 778 status ping only |
| `routing` | Velocity 4.4.1+1 | Transfer across two Vanilla 1.21.11 backends, changed inventory and rejection of the old survey |
| `routing` | Folia 1.21.11 build 14 | Region-owned edits, readback and restoration at x=0 and x=8192 |
| `via` | ViaVersion 5.13.2 on Paper 1.21.11 build 133 | A 26.1 client using protocol 775 connected through translation. This is a separate route |

## Repeat one check

On a [prepared lab](verification.md#prepare-a-private-lab), run the group or narrow it to a target and case.

```sh
node matrix.mjs --group attach --jobs 2
node matrix.mjs --group versions --target vanilla-26.4 --case movement
node matrix.mjs --group lifecycle --target spigot-1.21.11 --case persistence
node matrix.mjs --group routing --target velocity-1.21.11
```

The runner prints the report location before launching a server. Look for `at`, `error` and `replay` on a failed row. Run the entire target to recheck a failure. A partial case cannot establish a full pass.

## How to read the results

The local run and a clean GitHub Actions workflow run through `act` used the same Windows host. Each recorded **30 target runs** across six groups. Some builds appear in more than one group. After the targeted rechecks, each environment had 235 passing assertions and six skipped player checks on Pumpkin.

| First attempt | Follow-up |
| --- | --- |
| Local Vanilla 1.20.4 exceeded the shutdown deadline after the game checks | Two isolated repetitions stopped cleanly. The clean workflow passed all 15 direct versions on its first attempt |
| Local 26.3 client exited during the control pack switch | A second client session checked the swapped pack on the same server boot |
| Workflow 26.3 client exited before joining | A separate workflow job reran both clients. Each switched packs in process and rejected swapped items |

Both initial runs exited nonzero with 26 of 27 steps passed. The [index](verification.json) retains `originalStatus`, step timings, recheck hashes and the tested source fingerprint. The native Windows client failure remains intermittent.

Only `pass` establishes live evidence. `fail` records a failed assertion or runtime error. `blocked` identifies a missing prerequisite. `unsupported` marks a rejected combination. `skipped` and `untested` distinguish a deliberately omitted check from one that has no result yet.
