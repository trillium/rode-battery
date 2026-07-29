# Project agent memory

This file is the project's committed home for project-intrinsic agent knowledge: build, test, release, architecture, and sharp-edge notes that should travel with the code.

- Add durable project-specific notes here as they are discovered through real work.
- `capture/.build/release/rode-capture` (the Swift ScreenCaptureKit binary) requires a real
  WindowServer/Aqua connection. It has crashed with `CGS_REQUIRE_INIT` even from sessions
  where `launchctl managername` reports `Aqua` and `LimitLoadToSessionType Aqua` +
  `ProcessType Interactive` are set on the launchd agent (`deploy/com.trillium.rode-battery.plist`).
  If it crashes, a reboot or full logout/login is the next thing to try before assuming the
  binary itself is broken — don't just re-check the plist/permissions.
- The scheduler (`src/scheduler.ts`) only persists an HTML page (`config/runtime.json` →
  `page.outputPath`) — no JSON state file and no webhook are wired by default
  (`webhook.url` is `null`). A `WebhookNotifier` exists (`src/webhook.ts`) but needs a
  configured URL to do anything. Anything that wants to poll live readings
  (`CaptureReading` in `src/types.ts`) needs one of those added first.

## Maintaining this file

Keep this file for knowledge useful to almost every future agent session in this project.
Do not repeat what the codebase already shows; point to the authoritative file or command instead.
Prefer rewriting or pruning existing entries over appending new ones.
When updating this file, preserve this bar for all agents and keep entries concise.
