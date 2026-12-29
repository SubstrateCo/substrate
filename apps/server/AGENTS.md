# Server

- Use Bun and Hono. Keep APIs in `src/v1/<domain>/`. Version breaking contracts only. Preserve compatibility with supported desktop clients.
- Validate input with `@hono/zod-validator`. Share browser-safe schemas in `packages/contracts`. Export the Hono app type for type-only RPC imports.
- In `routes.ts`, use `shared/endpoint.ts` for scoped repository calls. Use `service.ts` for adapters, caches and multi-step operations. Keep persistence in `packages/database`. Publish effects only after commit. See [data access](../../docs/data-layer.md).
- Return `ServiceResult<T>` for expected outcomes. Use shared HTTP error mapping. Hide database errors, stacks and inaccessible metadata.

## Trust boundaries

- Let Better Auth handle `/api/auth` directly. Derive actor and organization from the session. Require verified email and membership for workspace operations.
- Check private grants and messaging membership separately. Admin cleanup grants no content access. Exclude personal records and DMs.
- Allow credentialed mutations only from trusted origins. Keep Electron web security enabled. Route desktop email links through `/desktop/open` with validated destinations. Never forward credentials across origins.
- Register devices in user scope, heartbeat in installation scope and authorize host operations in device scope.
- Internal agent MCP calls require the live turn, matching attempt and leased home installation. External MCP uses OAuth or API keys.
- Scope work and control hints to the owner. Conversation readers get safe presence only. Send invalidation hints without private content.

- Agent-work device and host routes (`/agent-work/device/*`, `/agent-work/host/*`) require a verified `sda_` device bearer credential, its matching installation, and current runtime epoch; browser cookies never authorize host execution.
- The server owns device registration, pairing, grants, credential rotation, revocation, and relay admission. Relay only scoped Device API traffic; strip platform cookies and bearer credentials, and revoke active tunnels/streams on device or grant changes.
- Execution transcripts, memory, harness configuration, and upstream MCP credentials stay on the Agent Device; owner APIs never execute a harness or substitute for a home-device lease.

## Tests

- Use API fixtures in `integration` for HTTP parsing, responses, origin checks and isolation. Test policy and error mapping locally. Test transactions in the database package.
- Cover credential combinations and production restrictions. Skip framework defaults and schema coercion.
