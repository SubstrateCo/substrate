# Agent Device

- This standalone Bun daemon owns native execution, the authenticated Device API, committed execution storage, harness workers, MCP credentials and outbound relay transport. It continues with zero UI clients.
- The server owns work admission, home-device leases, runtime epochs and organization grants. Verify device authority on each operation; fence execution and credentials when that authority ends.
- Compose product orchestration from `packages/agent-host` and product-neutral execution from `packages/harness-runtime`. Import no Electron or desktop implementation. Follow each package's scoped instructions.
- Store accounts separately; seal secrets in the daemon vault. Never send upstream or platform credentials to UI clients, or inherit them into harnesses. HTTP/SSE clients observe committed state; they never start extra host loops.
- Native preview is optional and injected through a validated, authenticated loopback callback. Headless services advertise it as unavailable. Tests inject capture and public model pricing transports; never contact live providers.
- Preserve gapless transcript sequence pagination across attempts and reconnects, 90-day retention, skill maintenance, OAuth cancellation and scoped live invalidations. Test beside each domain using root scripts.
