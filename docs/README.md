[Tickbridge](../README.md) / Documentation

# Tickbridge documentation

**Start here for the Rust build** · [Setup and operations](native.md) · [Coverage](native-verification.md) · [Measurements](native-performance.md) · [Architecture](redesign.md) · [Dependency inventory](dependencies.md) · [Codex skills](agent-skills.md)

Start with the [copyable setup prompt](../README.md#paste-this-into-your-agent) or use the [client configuration guide](clients.md). Once your agent can call `mc_status`, choose a task below.

## What are you working on?

| Task | Guide | Example |
| --- | --- | --- |
| Connect an agent | [Native setup](clients.md#native-setup) · [JS setup](clients.md#javascript-setup) | [Codex and JSON examples](../README.md#client-setup) |
| Use an existing Minecraft server | [Native](../README.md#connect-to-a-world) · [JS](getting-started.md#join-an-existing-server) | [Native attach](../examples/native-attach.json) · [JS target](../examples/target.json) |
| Test a Paper plugin | [Install a reviewed JAR](getting-started.md#test-your-own-plugin) | [Project configuration](../examples/project.json) |
| Make a menu purchase | [Optional shop example](getting-started.md#optional-shop-example) | [26.3 click scenario](../examples/purchase.json) |
| Run a multiplayer test | [Suites and checkpoints](suites.md) | [Four cases on two profiles](../examples/suite.json) |
| Design and verify a building | [Modeling and Studio](modeling.md) | [Alpine lodge](../examples/lodge.json) |
| Check resource packs | [Blockbench and real client captures](verification.md#resource-packs-and-client-evidence) | [Two lantern variants](../examples/lantern.bbmodel) |

## For agents

Use the [short operating guide](../AGENTS.md) to start a task. The [tool reference](agent.md#tools) lists operations and the [recovery guide](agent.md#when-a-request-fails) explains lost events, retries and overload. For a build, [compare the placed blocks](modeling.md#try-a-complete-build) before reporting success.

## For developers

- [Compatibility by server and route](compatibility.md) explains exactly which actions passed on each platform.
- [Troubleshooting](troubleshooting.md) covers setup, driver errors, stale references and failed tests.
- [Verification](verification.md) documents the private lab, reproduction commands and CI setup. The [index](verification.json) contains the measured results and artifact hashes.
- [Performance](performance.md) compares 1, 4 and 8 bots under the same workload. [Numeric results](benchmark-v2.json) are available for analysis.
- [Research notes](research.md) and [the general screenshot proposal](screenshot-plan.md) explain design decisions and future work.

[Changes in 2.0](../CHANGELOG.md) · [Roadmap](../ROADMAP.md) · [Contributing](../CONTRIBUTING.md) · [Security](../SECURITY.md) · [Dependencies](../THIRD_PARTY.md)
