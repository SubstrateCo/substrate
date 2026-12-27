# Device client

- Keep this SDK browser-safe: Web APIs and shared contracts only; no Electron, Node/Bun builtins, execution packages or server imports.
- Verify the expected device descriptor before sending grants, bootstrap tokens or sessions. Bind credentials and streams to the platform, owner, organization and execution device.
- Direct HTTP and relayed HTTP/SSE share the versioned Device API. An offline remote device never falls back to the client's local daemon. Execution belongs only to the daemon.
- Resume committed reads by cursor, reconnect with the supplied schedule, and abort streams and discard sessions immediately on revocation. Surface state changes so applications clear private caches.
- Use injected transports and real contract/router fixtures for credential isolation, concurrent clients and reconnect regression tests.
