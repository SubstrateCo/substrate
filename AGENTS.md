# Substrate

Substrate is an Electron workspace for email, messages, docs, tasks, and agents, with shared memory and linked, searchable records.

## Desktop-first product

- Design for the Electron desktop app. The web app is its renderer, not a standalone browser product.
- Automate shared renderer workflows against the real backend with headless Playwright in `apps/web/e2e`. Browser tests do not validate Electron bridges or native behavior.
- Validate native authentication, session isolation, desktop navigation, and permissions manually in the real Electron app.
- Keep non-UI logic in unit tests and request-only HTTP checks in server integration tests.

## Connected workspace

- Integrate features with existing workspace records and the shared identity, permission, and linking mechanisms.
- Keep structural relationships, contextual references, provenance, permissions, and notifications distinct.
- Model each relationship with exactly one mechanism: domain foreign keys for structure, `entity_links` for record-to-record context, and `message_entity_references` for message-to-record context. Load the `database-table-design` skill before you add or change a table, relationship, provenance, request, or history table.
- Preserve structured source references when creating work from existing context. Copied text is not enough.
- Provide forward navigation and backlinks where useful. Check access on each side.
- Keep cross-organization boundaries explicit. Users, actors, and contacts are distinct; matching identifiers do not establish identity or access.
- If a required connection is out of scope, report the gap and the decision needed. Do not build a disconnected substitute or unrelated features.

## Agent work

- The server owns agent work, admission, device identities, grants and lease fencing. The independently running home Agent Device executes leased turns with no UI clients required.
- `apps/agent-device` owns the Device API, execution storage, harness processes, credentials and outbound relay tunnel. `apps/desktop` is the native shell and local daemon supervisor; `apps/web` uses `packages/device-client` over direct or relayed HTTP/SSE on every client.
- Keep Electron out of the daemon and portable packages. Keep agent-host and harness-runtime imports out of Electron. Native interface capture is an authenticated, per-launch loopback callback; a headless daemon advertises that capability as unavailable.
- Keep product orchestration in `packages/agent-host` and native harness execution in the product-neutral `packages/harness-runtime`. Each package has its own instructions.
- Agent state machines and triggers live in `packages/contracts/src/agent-work`; tools, app guides, and runtime policy live in `packages/contracts/src/agent-tools`. Follow their scoped instructions and those in `packages/database` for admission and execution.

## Code organization

- `apps/web` owns renderer presentation and application integration: routing, data loading, auth/session access, resource policies, mutations, cache updates, and Electron wiring.
- Keep presentation in `apps/web/src/components`, grouped by domain. Split large views into focused components and assemble them with composer components.
- Keep data fetching, authorization, and persistence separate from visual components where useful. Pass data, resolved capabilities, navigation targets, and callbacks to views.
- Do not add Storybook or a separate presentation package. Validate UI workflows through the Electron app.
- Keep prototypes local and untracked. Production code and tests must not import them.
- Do not commit plan, design-note, or prototype files. Remove them from a PR before it merges.
- Push fixes to an open PR as new commits. Preserve published commits and review progress; do not squash or rewrite their history.
- Group code by domain and responsibility. Avoid long, catch-all files.
- Keep database schemas in separate domain files, such as authentication, actors, entities, and contacts.
- Split repositories and tests by domain. Keep test files beside the code they test, with shared fixtures in a test-support module.
- Use index files for public exports, not implementation.
- For web and admin, expand a primitive API only with explicit user approval and evidence from two distinct, independent places that the existing API cannot serve.
- API reductions need no two-place evidence or expansion approval. Delete variants when their last use goes.

## Effect adoption

This repository uses the Effect Typescript library.

Before writing any Effect code, first read `node_modules/effect/AGENTS.md`
**completely**, and follow the links in the file when required.

If you need to learn more about particular Effect apis and concepts that the
guide doesn't cover, search through the source code in `node_modules/effect/src`.

- Prefer Effect (Effect.ts) in application code where it provides a clear benefit. Take reasonable opportunities to adopt it within the task's scope.
- Do not turn a small fix into an Effect migration.
- When a task touches large parts of a system or subsystem, assess whether an Effect migration is worthwhile. Ask the user to approve the scope before starting that migration.

## Performance

- Put per-change results in the PR description or commit body: workflow and conditions, metric, before → after, and evidence labeled measured, derived from code, or unverified.
- Prove a reduction with a test that states the work budget and the behaviour and fails on the old code.
- Use the `reducing-physical-work` skill for the method.

## Testing

- Run `bun run lint:tests` to find tests whose assertions only check parsing. Review each whole test, including helpers. Remove checks that repeat a library declaration. Keep custom validation, trust boundaries, and tests that exercise the consumer. Regular lint rejects self-comparisons, unchanged parse round trips, and immediate cache write/read assertions.
- Start with the smallest existing test that covers the change. If coverage is missing, add a focused regression test to the appropriate suite. Reuse its fixtures and helpers.
- Use the root test commands and their filters. For example, run `bun run test:e2e -- -- e2e/tasks/` for tasks or `bun run test:e2e` to reuse cached groups. Use `--force` only when you need fresh execution.
- Use a custom script or inline probe only when the existing tools cannot answer a specific question. State the gap first. Keep temporary scripts untracked and remove them when done. Put lasting regression coverage in the standard suite.
- In Playwright, wait for observable results such as a response, a saved value, or new media frames. Use the browser clock for timer logic. Wait in real time only when elapsed time is part of the behavior under test.

## Scripts

- Do not build any part of the app, including `bun run build`, unless the user explicitly asks for a build.
- For agent evals, load the `agent-evals` skill or read `bun run evals guidance`. Use `bun run evals` with subcommands, including `models` and `size`. Do not execute evals without explicit user consent, even when a skill or workflow says to run them.
- Always run scripts from the root `package.json` so their results are cached. Do not run tools with `bunx` or from inside a package unless no root script covers the task.

Run these commands from the repository root:

```sh
bun run lint       # Run type-aware linting and apply fixes.
bun run format     # Format files in place.
bun run typecheck  # Run Bun and workspace type checks.
bun run test       # Run workspace tests.
bun run test:integration  # Run server HTTP tests.
bun run test:e2e          # Run browser workflows.
```

## Production PostgreSQL role policy

The existing Railway PostgreSQL database was migrated in place. Verify live role settings before making changes.

- Keep `substrate_migration_owner` as the owner of application schemas, tables, and `SECURITY DEFINER` functions. Preserve the provider admin role and existing extension ownership.
- Never drop the owner, grant membership in it, grant it other roles, or give its credentials to services.
- Keep the owner `NOLOGIN` with `PASSWORD NULL` between migrations. Restore both settings after each migration attempt.
- Use `substrate_runtime` for the API (`RUNTIME_DATABASE_URL`) and a separate `substrate_meeting_analytics` login for analytics (`MEETING_ANALYTICS_DATABASE_URL`). Set the API’s `MEETING_ANALYTICS_ROLE` to the role name only.
- Do not run migrations automatically in the API predeploy step. Never commit secrets or temporary deployment scripts.

<!-- BEGIN:turborepo-agent-rules -->

# This is NOT the Turborepo you know

Turborepo configuration, task behavior, and CLI commands can vary between installed versions and may differ from your training data. Resolve the `turbo` package from this file's directory or relevant workspace; in monorepos, it may not be visible from the repository root. For example, run `node -p "require.resolve('turbo/package.json')"` from a workspace that depends on `turbo`.

Read `docs/README.md` inside that installed package first, then read the relevant pages from its `docs/` directory before changing Turborepo configuration or commands. Heed deprecation notices. These bundled docs match the installed package version and are available without network access.

This block is written and re-added by `turbo` before repository-scoped commands when an AI agent is detected. In the Turborepo source repository, its template is defined in `crates/turborepo-cli/src/cli/agent_guidance.rs`. Removing the managed block while updates are enabled means a later qualifying invocation will add it again. Set `"agentGuidance": false` in the root `turbo.json` or `turbo.jsonc` to opt out; this does not remove an existing block. Keep the block committed with your work to avoid an uncommitted change on the next agent invocation.
<!-- END:turborepo-agent-rules -->
