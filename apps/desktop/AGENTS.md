# Desktop application

## Tests

- Skip primitive Zod type checks and Electron defaults. For discovery and bridge input, isolate the unsafe value. A token with a header break must meet the length rule so the test detects a missing character check.

## Agent work

- Agent execution lives exclusively in `apps/agent-device`. Electron is a shell and supervises the local daemon through `src/device-supervisor`; never import the host, harness runtime, or agent-work storage into main or preload.
- The minimal `substrateLocalDevice` bridge exposes local device status, preferences, reconnect, a folder picker, and an external URL opener. All agent data and commands use the Device API or owner HTTP APIs.
- Discovery does not confer process ownership. Never stop an attached external daemon when Electron closes. Pair only with a verified owner session and preserve account and platform boundaries.
- Preserve native windows, tray, deep links, updates, dictation, capture, notifications, calendar, settings, compatibility and the Better Auth session proxy in this shell.
- Native interface preview renders in an isolated Chromium session. Only a spawned daemon receives its random bearer and exact ephemeral loopback callback; validate Host and payload, and close it with the child or shell. Never pass a browser session or platform credential to this callback.
- Bundled devices can use this callback while the shell runs. Background services and external daemons must advertise their own actual capabilities and continue executing independently.
