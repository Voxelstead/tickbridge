
[Tickbridge](../README.md) / [Documentation](README.md) / Verification

# JavaScript verification

The original driver and platform results below describe Tickbridge 2.0. Use the [current matched checks](#api-compatibility) to compare a new checkout with the preceding release. For Rust use [native verification](native-verification.md).

[Compatibility](compatibility.md) · [Prerequisites](#prepare-a-private-lab) · [Shop test](#purchases) · [Resource packs](#resource-packs-and-client-evidence) · [CI and replays](#verification-and-ci)

A matrix row describes one build, driver and route. The [acceptance plan](../ROADMAP.md) fixes the cases. The [verification index](verification.json) records the measured results. A program that needs to choose a server should match its exact row and check the specific function. A successful ping only establishes network readiness.

## Attach

An operator can save this as `local/attach.json` and run `node server.mjs --attach local/attach.json` for an authorized local test server.

```json
{
  "host": "127.0.0.1",
  "port": 25565,
  "auth": "offline",
  "version": "26.4",
  "players": ["LabAlice"],
  "allow": ["move"]
}
```

Omit `allow` for a read-only player after joining. For the other drivers, exact approved chat commands go in `commands`. Offline mode requires a literal loopback address. A configured `marker` must appear in the advertised MOTD. Attach has no Observer, management, test case, shop or Studio endpoint. Existing `--target` and managed profiles remain available.

The agent reads `mc_status`, starts a session and compares `mc_observe` with a recorded baseline. The [shared conformance test](../src/conformance.mjs) verifies grants before joining. It checks the login packet, protocol, spawn and finite coordinates. The fixture supplies three stone blocks through its private console. The bot must see exactly three stone blocks. A 650 ms walk must displace the player by more than 0.8 blocks. After reconnect, a new session must still see the items and be within 0.6 blocks of the displaced position. Lifecycle cases restart the actual process before reconnecting. The MCP side of every attach test lacks console access.

| Group | Targets | Scope |
| --- | --- | --- |
| `attach` | Vanilla and Paper at 1.21.11 and 26.1.2 | Identical plugin-free checks on four servers |
| `versions` | Vanilla 1.8.8, 1.8.9, 1.12.2, 1.16.5, 1.18.2, 1.19.4, 1.20.1, 1.20.4, 1.20.6, 1.21.8, 1.21.11, 26.1.2, 26.2, 26.3, 26.4 | Direct connections, one row per build |
| `lifecycle` | Vanilla, Paper 133, Purpur 2568 and Spigot 4598 on 1.21.11 | Isolated start, stop, restart and persistence |
| `via` | 26.1.2 driver to Paper 1.21.11 with ViaVersion 5.13.2 | Separate translated route |
| `platforms` | Fabric, NeoForge, Minestom and Pumpkin | The first three use attach. Pumpkin exercises native startup and the protocol 778 status response only |
| `routing` | Velocity and Folia | Backend transfer and independent region-owned writes, readback and restoration |

Use `node matrix.mjs --group attach --jobs 2` to run a group. The default concurrency is one. A matrix prints the JSON report location before launching its first server. For example, `node matrix.mjs --group lifecycle --target spigot-1.21.11 --case persistence` isolates the restart proof. Use `--case inventory` to stop earlier. Movement requires reconnect for confirmation. The complete lifecycle and movement checks also cover their prerequisites. Use `--target` alone for proxy, region or native boot tests. Every process starts with its own local directory, MOTD marker and port. Keep the fixture logs and setup directories local.

For a separate recovery stress test run `node tools/context-proof.mjs`. Its Vanilla 1.21.11 fixture lowers view distance, requests eight out-of-view cells and rejects a model copy from the incomplete survey. It forces a journal wrap with 264 local messages. A later message must be observable after synchronization. A respawn and a transfer to the Nether each invalidate an outstanding read, an old survey and a cached response. A final reconnect must also reject the old request. This check also runs in the full private workflow.

A feature has one of six states. `pass` requires a live assertion. `fail` records a contradiction or runtime error. `blocked` records a missing prerequisite. `unsupported` covers a rejected combination. `skipped` identifies omitted checks. `untested` identifies checks with no attempt yet. A restricted replay leaves omitted checks without a pass. Never promote a route or an entire API from another route's results.

## Drivers and boundaries

The JavaScript MCP service and Mineflayer remain the public interface. One process owns one protocol stack. `261` uses the separately locked upstream driver through 26.1.2. The 1.8.9 server shares protocol 47 with the 1.8.8 client. The 26.1.2 server shares 775 with the 26.1 client. `263` uses the pinned community stack for 26.2 and 26.3. A successful 26.2 run is local compatibility evidence for the tested functions.

The [264 adapter](../drivers/264/index.mjs) applies a registry and packet delta in a dedicated stdio process to keep the 26.3 stack intact. It handles protocol 778 login, compression ordering, position updates and registry changes. It reuses the 26.3 chunk implementation. It permits offline loopback movement and observation only. Recipe search, new block physics, custom components, full entity behavior, Microsoft login and arbitrary mods are outside that support claim. Unknown new collision shapes are treated conservatively. To regenerate the data, run the matching pinned Vanilla server bundle in each of `runtime/data263` and `runtime/data264` with JDK 25 and `java -DbundlerMainClass=net.minecraft.data.Main -jar <server.jar> --reports`. From the repository root run `node drivers/264/generate.mjs`. Review the delta and rerun the matrix.

Fabric and NeoForge load compiled fixture mods with a unique run marker. NeoForge then restarts with a required client channel. A vanilla bot must return `CLIENT_MOD_REQUIRED`. A generic timeout fails the negative control. Minestom embeds a minimal Java server with persistent state during reconnect. Velocity transfers one bot between two isolated Vanilla backends. Both backend logs, the change from three stone to five dirt, a new session and rejection of an old survey are checked. Folia uses its region scheduler at x=0 and x=8192. Each task verifies ownership, disallows a remote operation and restores the original block.

## Prepare a private lab

1. Install Node 24, Git and PowerShell 7. Use a disposable Windows x64 account with a graphical session for the full suite. Set `JAVA_HOME` to JDK 25 and set `JAVA_8_HOME`, `JAVA_17_HOME` and `JAVA_21_HOME` to matching runtimes. Java 21 and 25 need `javac` and `jar`. Each server pin specifies its major version. The runner probes the actual runtime.
2. Run `npm ci --ignore-scripts --no-audit --no-fund` separately in the repository root, `drivers/261` and `drivers/blockbench`. The optional Blockbench dependencies include the ZIP codec used by the matched baseline. Keep Git history through `69c72445a99e18aa2ee49eacab456cffe33c0633`. An exported CI copy can point `TICKBRIDGE_BASE_REPO` at a trusted repository with this revision.
3. Review the [Minecraft EULA](https://www.minecraft.net/eula). Set `TICKBRIDGE_EULA_FILE` to an existing file that the operator has already approved for these local test servers. An absent, false or ambiguous file blocks fresh Minecraft fixtures. The runner never creates consent. Set `TICKBRIDGE_CLIENT_HOME` to a licensed Java Edition installation for the visual checks. Use private data paths outside Git.
4. The artifact cache defaults to `runtime/cache`. Set `TICKBRIDGE_ARTIFACT_CACHE` to reuse a trusted local cache in a clean checkout. [fixtures.json](../fixtures.json) and [profiles.json](../profiles.json) pin the inputs. On a cache miss the runner can fetch pinned server binaries. Use the same volume for the checkout and cache to support hard links. Keep runs, logs, identities, client assets, server JARs and compiled plugins out of source control.
5. Pre-stage the three special dependencies below. Run `node fixtures/prepare.mjs 261` and `node fixtures/prepare.mjs 263` for individual managed tests, or let `node verify.mjs` prepare them. Both commands use the existing EULA file and check server hashes. Paper builds each changed plugin from its source, descriptor, compiler, profile and actual library bytes. It verifies a cached output before reuse.

### Dependencies prepared by the operator

- **Spigot** uses a private local BuildTools output. BuildTools 203, SHA-256 `6b3bf3238be93f5fbb34312cf3451e749247689aa1936d705c4531b5533e5a5f`, ran on JDK 21 from `runtime/spigot-build` with `java -jar ../cache/BuildTools.jar --rev 1.21.11 --compile SPIGOT --output-dir ../cache`. Retain the approved `spigot-1.21.11.jar` locally. A rebuild may have different bytes. A different hash needs review and a new pinned run before it can establish support.
- **NeoForge** uses the installer URL and hash under `neoforge-1.21.11`. From an empty `runtime/cache/neo` directory, run `java -jar ../neo-installer.jar --installServer` with JDK 21. The verifier checks the complete library JAR inventory before compiling the server mod.
- **Minestom** uses the bundled [Maven project](../fixtures/minestom/pom.xml). From the root run `mvn -B -f fixtures/minestom/pom.xml org.apache.maven.plugins:maven-dependency-plugin:3.8.1:copy-dependencies -DoutputDirectory=<absolute-cache-path>/minestom` with Maven 3.9.6. Verify the pinned dependency inventory. The explicit Adventure API dependency resolves the required runtime API.

## Purchases

Run `node test/shop.mjs cli 263` and `node test/shop.mjs mcp 263`. Repeat with `261`. The CLI test drives the player implementation directly. The second test starts the stdio MCP service, opens a real SDK connection and discards the matching JSON-RPC response before it reaches the caller. Both use a two-player menu purchase and one stable order ID. The witness verifies the unique sale message and checks its own balance. The buyer reconnects and repeats the order. The ledger, balance, four planks, bot and Paper inventory comparison, sale count and restart persistence must agree. The proof covers a normal restart in the same world. Abrupt disk failure and third-party shops require separate persistence guarantees.

## Resource packs and client evidence

Run `node server.mjs --profile 263 --blockbench examples/lantern.bbmodel` to enable `mc_pack`. Pass a unique `requestId` and `version` of `26.1.2` or `26.3`. Tickbridge runs the pinned headless Blockbench MCP in a separate process against a scratch copy. It queries model metadata and validates four geometry gates. The pack compiler accepts a flat Java block model with 1 to 128 unrotated cubes, six defined faces per cube and two embedded 16×16 PNG variants. The input limit is 2 MB. Unsupported transforms, meshes and animated assets are rejected.

The ZIP contains pack metadata, two textures, two Java models and two item definitions. The example replaces only stick and feather graphics. The formats are `84.0` and `97.1`. Building the ZIP is a preview result. Run `node test/packs.mjs` to open isolated local clients, or select `261` or `263` as its argument. Use a working OpenGL driver for 261 and Vulkan for 263. This test never reads launcher credentials or changes the normal client's options.

The test selects the first local file before launching the client. It uses OpenAL Soft's no-output driver in the disposable test process. The client checks both active item definition sources, captures its framebuffer and records the selected file's SHA-256. A calibrated assertion checks amber on the left and teal on the right. The harness reloads a second ZIP with the variants swapped, requires `ITEM_VARIANT_MISMATCH`, then verifies the reversed colors. Both captures must share one server boot. A Windows 26.3 native access violation during the second capture permits one bounded client reconnect with the control pack already selected. Such a run reports `clientSessions: 2` and the original exit code under `recovery`. Neither an incorrect image nor a hash mismatch qualifies for recovery. A one-client result verifies an in-process reload. The test checks these two items and viewpoints. It does not expose a general-purpose screenshot command or verify arbitrary packs. See `runtime/pack-results.json` and each camera directory's `proof.json` and PNGs.

## API compatibility

Run `node test/load.mjs` to compare with `69c72445`. That revision has the same dependency tree as this checkout. The former historical control, `ff0ca5cb`, used different releases of the SDK, Zod and UUID. The harness stops with `BASELINE_DEPENDENCIES_CHANGED` if package versions or metadata differ. To reproduce the [older numbers](performance.md), use the original 2.0 checkout and its lockfile.

After the load test has extracted the Git baseline, run `node tools/api-audit.mjs`. The probe checks the archived sources, opens separate MCP stdio sessions and compares each input schema to its earlier definition. The only allowed additions to an existing input are optional `detached` and `links` for `mc_model`, plus `atLeast` on inventory predicates for `mc_wait` and `mc_scenario` in the detailed catalog. Required keys, other constraints, resource URIs, prompts and arguments must match. Existing top-level status fields must remain present.

Both profiles passed all four configurations. Each retained 32 default schemas, 26 with the existing-server example, and 34 in both Studio-plus-suite variants. See `runtime/api-audit.json` for the expected extensions and any new tools. Separate live tests check gameplay.

## Verification and CI

Run `node verify.mjs` to execute all gates. Run `node verify.mjs --changed <base-sha> --plan` to inspect the affected checks. Run again without `--plan` to execute. The plan includes staged, unstaged and untracked source changes. Shared or unknown inputs trigger full verification. Narrow changes select relevant checks. Documentation changes still run `npm test`. Each group finishes before the next, with at most two matrix workers or two profile jobs at once. Run the load comparison on an otherwise idle lab.

`runtime/matrix/verify-*/results.json` contains the source fingerprint, locks, pin digests, binary hashes, step timing, log and proof references, and a replay for each step. Matrix failures include the target and failed assertion. The verifier keeps independent checks running after an error and exits nonzero on any failed gate. The complete plan also includes the recovery test. Standalone live, feature, project, Studio and palette test edits select just that pair of profiles. Private checkouts on the same host can share the same artifact cache. The verifier reserves the fixed Paper listeners by creating `verification.lock` there before building. It releases the reservation after the last managed test. Other verifiers wait up to 20 minutes. If a verifier is forcibly terminated, inspect the PID and verify that no lab is active before removing a stale lock. Use the [performance report](performance.md) for the matched comparison and the raw timer caveat.

For a single failed matrix target, use `node tools/recheck-matrix.mjs <results.json> versions vanilla-1.20.4`, replacing the group and target as needed. This runs the complete target in a fresh directory, records its source fingerprint and links the old and new report hashes. To include it in the offline comparison, supply `--local-matrix-replay <replay.json>` or `--ci-matrix-replay <replay.json>`. The exporter requires matching builds, drivers, locks, platforms and runtimes. It retains the failed group's original status and identifies the successful recheck. A partial `--case` replay cannot qualify.

For a failed client capture, preserve the original report. Run `node tools/recheck-packs.mjs <results.json>` in the same workspace to execute both client versions again under the managed lab reservation. It produces a separate `replay.json` linked by SHA-256. A successful replay must supply new active hashes and pixels for both positive and negative controls. The export accepts `--local-pack-replay <replay.json>` or `--ci-pack-replay <replay.json>` when the source is unchanged and the two reports agree. Each failed step must have a matching replay. The exporter accepts at most one complete matrix target replay and one pack replay per environment. The original status stays visible. A replay cannot repair a different failed step.

The [contract workflow](../.github/workflows/check.yml) runs without a server. The [live workflow](../.github/workflows/lab.yml) is manual and requires an authorized, private Windows runner labeled `tickbridge-lab` with the prerequisites above. Give the runner read-only repository access. Use only reviewed revisions. A live run can compile and execute project code, launch graphical clients and write local worlds. The job includes no publish or upload step. A local `act` run uses the same workflow with a clean exported source tree in `TICKBRIDGE_CI_WORKSPACE`, the hash-checked artifact cache and the baseline repository. It skips only the remote checkout.

The recorded run used `act` 0.2.99 in host mode on Windows. The lab job executed in a separate clean copy, with no hosted runner or uploaded artifacts. To repeat it, prepare a disposable copy of the exact source revision including the lockfiles and workflow. Set `TICKBRIDGE_CI_WORKSPACE` to that directory, `TICKBRIDGE_BASE_REPO` to the repository with history and `TICKBRIDGE_ARTIFACT_CACHE` to the shared cache. Use absolute paths and set the approved Java, client and EULA paths described above. Run this in PowerShell from the reviewed repository.

```powershell
$empty = New-TemporaryFile
$variables = @(
  'TICKBRIDGE_CI_WORKSPACE', 'TICKBRIDGE_BASE_REPO', 'TICKBRIDGE_ARTIFACT_CACHE',
  'TICKBRIDGE_EULA_FILE', 'TICKBRIDGE_CLIENT_HOME',
  'JAVA_HOME', 'JAVA_8_HOME', 'JAVA_17_HOME', 'JAVA_21_HOME'
)
$flags = @(
  'workflow_dispatch', '-P', 'tickbridge-lab=-self-hosted',
  '--bind', '--action-offline-mode', '--pull=false',
  '--env-file', $empty.FullName, '--secret-file', $empty.FullName,
  '-W', '.github/workflows/lab.yml'
)
foreach ($key in $variables) {
  $value = [Environment]::GetEnvironmentVariable($key)
  if (-not $value) { throw "Missing $key" }
  $flags += @('--env', "$key=$value")
}
try {
  act @flags
  if ($LASTEXITCODE) { throw "Workflow exited with $LASTEXITCODE" }
} finally {
  Remove-Item -LiteralPath $empty.FullName
}
```

Host mode executes the workflow directly under the lab account. Use only a trusted revision. Offline action resolution still allows the job to request pinned packages and fixtures. Use a Git checkout for a selective `--changed` job.

To check the two completed reports and refresh the review tables, run `node tools/report.mjs <local-results.json> <ci-results.json>` on a machine that has both private workspaces. This local exporter verifies the file hashes and requires matching source fingerprints, build artifacts, matrix outcomes, shop results and active pack hashes. Its exported metadata excludes raw chat, accounts, machine-specific paths and screenshots. Open `runtime/verification.html` to filter the results by group or version, inspect a replay command, compare timings and toggle the expected and swapped screenshots. The offline viewer links to the original local captures. The exporter also checks the two ZIP files in each camera directory. Keep both camera directories and the original evidence files intact until verification is complete.

A single-run audit uses `node tools/report.mjs --check <results.json>` with the same replay flags. The example below recreates this comparison from its private runs. Set `$env:CI_RESULTS` to the absolute path of the CI job's results file. Set `$env:CI_PACK_REPLAY` to the absolute path of the CI job's `runtime/matrix/pack-replay-dtzUia/replay.json`. The CI paths in the index are relative to that workspace. The follow-up job used the same host runner and original CI workspace to run `node tools/recheck-packs.mjs runtime/matrix/verify-3mJyVd/results.json`. It verified both versions without reinstalling or changing the tested code.

```powershell
node tools/report.mjs runtime/matrix/verify-TpM4Ut/results.json "$env:CI_RESULTS" --local-matrix-replay runtime/matrix/matrix-replay-skG11d/replay.json --ci-pack-replay "$env:CI_PACK_REPLAY"
```
