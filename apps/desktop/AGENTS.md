# Desktop

- Agent execution lives exclusively in `apps/agent-device`. Electron is a shell and supervises the local daemon through `src/device-supervisor`; never import the host, harness runtime, or agent-work storage into main or preload.
- Validate IPC input. Derive account and organization scope from the verified session. Check requested organizations against that scope.
- Expose only local device status, preferences, reconnect, folder picker, and external URL opener through `substrateLocalDevice`. All agent data and commands use the Device API or server HTTP.
- Discovery does not confer process ownership. Never stop an attached external daemon when Electron closes. Pair only with a verified owner session and preserve account and platform boundaries.
- Preserve native windows, tray, deep links, updates, dictation, capture, notifications, calendar, settings, compatibility and the Better Auth session proxy in this shell.
- Native interface preview renders in an isolated Chromium session. Only a spawned daemon receives its random bearer and exact ephemeral loopback callback; validate Host and payload, and close it with the child or shell. Never pass a browser session or platform credential to this callback.
- Bundled devices can use this callback while the shell runs. Background services and external daemons must advertise their own actual capabilities and continue executing independently.
- In bridge tests, isolate the unsafe input. A token containing a newline should pass the length check.
