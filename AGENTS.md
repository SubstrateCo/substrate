# Substrate

Design desktop-first. `apps/web` serves Electron and browsers. Check native capabilities before using a bridge.

## Workspace boundaries

- Reuse workspace identity, permissions and records. Keep users, actors and contacts distinct. Check access on both sides of a link and across organizations.
- Load `database-table-design` before changing tables, relationships, provenance, requests or history. Use domain keys for structure, `entity_links` for record context and `message_entity_references` for message context. Represent each relationship once.
- Preserve structured sources. Provide useful links and backlinks. Flag missing connections before building a disconnected feature.
- The server owns agent work, admission, device identities, grants and lease fencing. The independently running home Agent Device (`apps/agent-device`) executes leased turns with no UI clients required. `apps/desktop` is the native shell and local daemon supervisor; `apps/web` uses `packages/device-client` over direct or relayed HTTP/SSE. Keep Electron out of the daemon and portable packages, and keep `packages/agent-host` and `packages/harness-runtime` out of Electron. Keep product orchestration in `packages/agent-host` and native execution in `packages/harness-runtime`.
- Follow `packages/contracts/src/agent-work` for transitions and triggers. Load `mcp-tool-design` before changing tools, handlers, app guides, agent instructions or runtime policy.

## Changes

- Group code by domain. Colocate tests and share fixtures in test support. Reserve index files for exports.
- Keep prototypes untracked and out of production and test imports. Exclude plans and design notes from commits. Push open PR fixes as new commits; preserve published history.
- Web and admin primitive API expansions require explicit approval and two independent uses the existing API cannot serve. Reductions need neither. Delete unused variants.
- Before writing Effect code, read `node_modules/effect/AGENTS.md` completely and follow required links. Check `node_modules/effect/src` for undocumented APIs. Use Effect where useful. Keep small fixes focused; get approval before migrating a subsystem.
- For performance work, use `reducing-physical-work`. Test behavior and a work budget against the old code. Put before/after evidence in the commit or PR.

## Commands and tests

- Use root `package.json` scripts and filters. Use `bunx` or package-local commands only when no root script covers the task.
- Get explicit permission before building the app or running agent evals. For evals, load `agent-evals` or run `bun run evals guidance`.
- Start with the smallest relevant test. Reproduce regressions before fixing them. Use `bun run test:unit` for web and contracts without services.
- Test product behavior. Skip schema round trips, library defaults and immediate cache write/read checks. Run `bun run lint:tests` and review flagged tests with their helpers.
- Use server integration tests for HTTP boundaries and headless Playwright against the real backend for shared UI regressions. `bun run test:e2e -- -- e2e/tasks/` filters by directory and may build a test bundle. Check native auth, isolation, navigation and permissions manually in Electron.
- Use temporary probes only for gaps in existing tools. State the gap first, keep probes untracked and remove them afterward.

## Production PostgreSQL

- Verify live Railway roles before changes. Preserve provider admin and extension ownership. Keep `substrate_migration_owner` as owner of application schemas, tables and `SECURITY DEFINER` functions.
- Never drop the owner, grant membership in either direction or give services its credentials. Restore `NOLOGIN` and `PASSWORD NULL` after every migration attempt.
- Use `substrate_runtime` for `RUNTIME_DATABASE_URL` and `substrate_meeting_analytics` for `MEETING_ANALYTICS_DATABASE_URL`. Set the API's `MEETING_ANALYTICS_ROLE` to the role name only.
- Never run migrations in API predeploy or commit secrets or temporary deployment scripts.

<!-- BEGIN:turborepo-agent-rules -->

# This is NOT the Turborepo you know

Turborepo configuration, task behavior, and CLI commands can vary between installed versions and may differ from your training data. Resolve the `turbo` package from this file's directory or relevant workspace; in monorepos, it may not be visible from the repository root. For example, run `node -p "require.resolve('turbo/package.json')"` from a workspace that depends on `turbo`.

Read `docs/README.md` inside that installed package first, then read the relevant pages from its `docs/` directory before changing Turborepo configuration or commands. Heed deprecation notices. These bundled docs match the installed package version and are available without network access.

This block is written and re-added by `turbo` before repository-scoped commands when an AI agent is detected. In the Turborepo source repository, its template is defined in `crates/turborepo-cli/src/cli/agent_guidance.rs`. Removing the managed block while updates are enabled means a later qualifying invocation will add it again. Set `"agentGuidance": false` in the root `turbo.json` or `turbo.jsonc` to opt out; this does not remove an existing block. Keep the block committed with your work to avoid an uncommitted change on the next agent invocation.
<!-- END:turborepo-agent-rules -->
