[Tickbridge](README.md) / [Documentation](docs/README.md) / Contributing

# Contributing to Tickbridge

For Rust use `cargo fmt --check`, `cargo clippy --locked --all-targets -- -D warnings`, `cargo test --locked`, `cargo build --locked` and `node test/native-stdio.mjs --debug` with Node dependencies installed. Reproduce the affected [live checks](docs/native-verification.md) when authorized. Preserve unknown states and write guards. Keep private manifests and traces under `runtime/`.

A useful change starts with a game effect someone else can reproduce. For a menu fix, describe the starting inventory, the item clicked and what the player and server should each observe.

## Start with the small tests

Install Node.js 24 and run these commands from the repository root. The unit tests run without a Minecraft world.

```sh
npm ci --ignore-scripts
npm ci --prefix drivers/261 --ignore-scripts
npm test
```

Run `node verify.mjs --changed <base-sha> --plan` with the commit you started from. The plan considers staged, unstaged and untracked changes. It lists relevant commands without starting the live lab.

## Choose a focused check

| Change | Example |
| --- | --- |
| Documentation or client setup | Run `node tools/mcp-config.mjs --help`, follow the changed instructions and verify links and sample inputs. |
| Paper player behavior | `node test/live.mjs 263` |
| Order recovery | `node test/shop.mjs cli 263` and `node test/shop.mjs mcp 263` |
| Building and restoration | `node test/studio.mjs 263` |
| Version support | `node matrix.mjs --group versions --target vanilla-26.4` |
| Cross-version change | `node suite.mjs examples/suite.json --profile both --parallel` |

Use the [managed lab setup](docs/getting-started.md) for Paper tests. The [full matrix](docs/verification.md#prepare-a-private-lab) has additional prerequisites. Run live tests only against authorized, disposable targets. If you cannot run a case, state what was missing. A protocol mapping alone does not establish support.

## Share a change

- Explain the observable behavior, affected version, server build, driver and route.
- Include the smallest reproduction command and results. For a regression, preserve the original failure separately from any successful recheck.
- Keep existing MCP inputs compatible. Record behavior or permission changes in the [agent guide](docs/agent.md).
- Review the staged diff for secrets, local paths and game data. Keep client settings, worlds, JARs, original game files and private evidence out of Git. See [security and reporting](SECURITY.md#sensitive-data).
