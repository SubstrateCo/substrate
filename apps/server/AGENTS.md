# Server application

See [Data access and new systems](../../docs/data-layer.md) for authorized HTTP/MCP paths and new-domain integration. Keep services on scoped repositories and publish only committed effects.

- Run on Bun with Hono. Prefer Hono APIs and official middleware over custom HTTP infrastructure.
- Put versioned application APIs in `src/v1/<domain>/`. Add `src/v2/<domain>/` only when a breaking contract requires it, not for each release.
- Domains with server-side orchestration (adapters, caches, multi-step coordination) keep `service.ts`; straightforward scoped repository operations can be wired directly in `routes.ts` through `shared/endpoint.ts`. Split larger domains by responsibility.
- Keep routes thin: validate HTTP input, read request context, delegate to a service or `shared/endpoint.ts` scoped repository call, and map its result to an HTTP response. Do not put domain policy, raw database queries, or actor provisioning in routes.
- Validate untrusted request input with `@hono/zod-validator` middleware. Put browser-safe input schemas and common result contracts in `packages/contracts`.
- Services return `ServiceResult<T>` for success and expected failure. Use shared error codes and HTTP mapping. Do not expose database errors, stack traces, or inaccessible record metadata.
- Better Auth owns its HTTP protocol under `/api/auth`. Do not wrap its responses in the application result envelope.
- Send desktop email links through the public `/desktop/open` handoff. Use the shared desktop destination validator; never accept arbitrary redirects or forward session credentials to another origin.
- Keep Better Auth configuration, hooks, and session infrastructure in `src/auth/`, and email in `src/mail/`. The renderer uses Better Auth client APIs, never server imports.
- Keep persistence in `packages/database`. Share services and repositories across API versions; version adapters and contracts, not the database layer.
- Derive user identity, active organization, and actor scope from the authenticated session. Require verified email and membership. Organization roles do not bypass private resource grants or messaging membership. Human admins use the organization resources endpoints for metadata and cleanup, not content or membership management. Contacts remain workspace-wide; personal records and DMs are not organization cleanup targets.
- Validate mutation origins against explicit trusted frontend origins. Never use wildcard credentialed CORS or disable Electron web security.
- Preserve structured source references, relationship permissions, and organization boundaries in connected workflows.
- Stay compatible with supported installed desktop clients. Prefer additive contracts and coordinate breaking API and database changes.
- Export the Hono application type for the renderer's typed RPC client. Client imports of server types must be type-only.
- Test application contracts, status/error mapping, validation boundaries, access policies, and workflows. Do not test Hono or Better Auth internals. Keep unit tests beside their domain.
- Skip Better Auth's rate-limit counters, encryption round trips, and Ajv's built-in keyword checks. Cover API key isolation, secret version selection, and which schema drafts the server accepts.
- Skip environment tests that only repeat Zod trimming, numeric coercion, or field passthrough. Test which credentials must be supplied together and which settings production forbids.

## Agent work

- Agent-work device and host routes (`/agent-work/device/*`, `/agent-work/host/*`) require a verified `sda_` device bearer credential, its matching installation and current runtime epoch, resolved by the device scopes. Browser cookies never authorize host execution. Owner UI APIs remain on verified Better Auth sessions. Host wire contracts live in `@substrate/contracts/agent-work/control`.
- MCP calls require a `TurnContext` (`turnId`, `attempt`) for every tool, read or write. The turn must be live, in that attempt, and leased by the agent's home device, which must be the installation in the request header.
- Heartbeats renew the device's turn leases. A one-minute timer in `main.ts` ends turns whose daemon went away. A 30-second timer fires due routines; their work waits in the queue until the home Agent Device claims it, regardless of connected UI clients.
- Owner work routes (`work-routes.ts`: activity, conversation work, turns, routines, and the turn, item and new-topic commands) are workspace scoped and reach only the caller's own agents. Their views and inputs live in `@substrate/contracts/agent-work`.
- The conversation-work read also returns `presence` to every member who can open the conversation: other people's agents working there, with safe fields only (agent, anchor message, thread, running or waiting).
- Publish agent-work hints without data, to the owner's audience. The home host syncs on these hints, so owner commands reach it the same way. A turn's start, pause, resume and end also send a `messaging`/`agent-presence` hint to its session's conversations.
- The server owns device registration, pairing, grants, credential rotation, revocation and relay admission. Relay only scoped Device API traffic; strip platform cookies and bearer credentials. Revoke active tunnels and streams on device or organization grant changes.
- Execution transcripts, memory, harness configuration and upstream MCP credentials stay on the Agent Device. Browser owner APIs never execute a harness or substitute for a home-device lease.

## Integration tests

- Test input variants, policy decisions, and error mapping beside the schema or function without a database. Use `bun run test:unit` for shared contracts and web tests. Keep an HTTP example when request parsing, session scope, or the response itself matters.
- Put request-only HTTP integration cases in `integration`, using API fixtures without browser pages or viewport matrices. Cover HTTP permission, origin, and isolation boundaries here; keep repository and transaction edge cases in database tests.
- Manually check native transport, visible permission controls, and removal of cached private content in Electron. Do not repeat the full API policy matrix through the UI.
