# Tickbridge | Screenshots for the agent

**Status** — The general agent camera remains a proposal. Tickbridge 2.0 adds a [dedicated real-client capture fixture](verification.md#resource-packs-and-client-evidence) for resource pack verification. `mc_view` continues to provide model and survey previews.

## What the agent sees

One call to `mc_screenshot` with `{"player":"LabAlice"}` should return a fresh PNG directly in a vision-capable MCP conversation. The agent can inspect a doorway, move the bot, take another picture and check whether its view changed. No path, separate image viewer or user interaction is needed.

The research report describes Mineflayer → Prismarine Viewer → browser screenshot in the test feedback section, line 193. Its architecture diagram also suggests automatic screenshots on failure. The fastest first release should reuse a running viewer across calls.

## Capture choices

| Source | Intended use | Requirements |
| --- | --- | --- |
| `viewer` | Fast first-person view of the world known to Mineflayer | Version-matched [Prismarine Viewer](https://github.com/PrismarineJS/prismarine-viewer), an isolated local page and [Playwright capture into memory](https://playwright.dev/docs/screenshots#capture-into-buffer). |
| `client` | Original game rendering, resource packs, lighting and visual fidelity | Optional, operator-configured Minecraft test client on a managed lab. A dedicated spectator can match the viewpoint. Its HUD and open screens belong to the spectator, so exclude them from claims about the bot's UI. |
| Existing `mc_view` | Model previews, sections and depth probes | Continue labeling these as schematic views. Offer this option explicitly if no textured renderer is available. |

**Compatibility gate** — The [upstream version list](https://github.com/PrismarineJS/prismarine-viewer/blob/master/viewer/lib/version.js) checked on 2026-12-16 includes 26.1 and omits 26.3. Test 26.1 first against Paper 26.1.2. For 26.3 verify the driver, state IDs, models and assets, including poplar, before enabling the viewer. Report unsupported versions clearly. Never silently substitute older textures. The existing one-off Java capture demonstrated the feasibility of the client route on 26.1.2.

## Proposed contract

- Require `player`. Allow `source` with default `viewer`, `width` with default 960 and maximum 1920, and a bounded `timeoutMs`. Advertise availability by profile in `mc_status`.
- Return one [MCP image content block](https://modelcontextprotocol.io/specification/2025-11-25/server/tools#image-content) with MIME type `image/png`. Reuse the image response path already used by `mc_view` in `server.mjs`. Keep encoded bytes out of the text and structured metadata.
- Report source, game and asset versions, player, dimension, eye position, yaw, pitch, timestamp, frame ID, loading status, dimensions and latency. Reject stale images after reconnects, world changes or camera movement. Return an explicit timeout or missing-renderer error when a valid frame cannot be produced.
- Keep the renderer private to the MCP process. Only accept configured players. Use an isolated browser context with local assets and no caller-supplied URLs, scripts, file paths or desktop captures. Keep captures in memory by default. Shut the viewer down on disconnect or idle expiry.

## Delivery and acceptance

1. **Viewer proof.** Attach a first-person viewer to the existing bot. Wait for requested chunks, completed mesh updates and a painted frame matching the latest pose. Capture just the canvas. Check the front door, stairs, stained glass and lanterns against the lodge screenshots.
2. **Agent loop.** Return the image directly through MCP. Verify that a vision-capable client can describe a visible feature, turn 90 degrees, see the changed view and confirm a placement with `mc_compare`. Reject unknown chunks rather than presenting them as empty space.
3. **Performance.** Measure cold start separately from 30 warm 960 × 540 captures per supported profile. Proposed warm p95 target under 500 ms. Record payload size and peak memory. Reuse browser and scene resources, coalesce simultaneous requests only for identical views, and never cache across block updates.
4. **Failure evidence.** Opt in to one screenshot on a failed suite step. Attach it to the failure with the event marker and step ID. Preserve the original failure if capture times out. Validate cleanup after cancellation, restart and reconnect.
5. **Native option.** Add a separate, explicitly enabled lab camera for fidelity comparisons. Test against the same coordinates and time of day. Keep personal sessions and account credentials outside the capture path.
