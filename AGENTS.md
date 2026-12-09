# Substrate

Substrate is an Electron workspace for email, messages, docs, tasks, agents, and CRM, with shared memory and linked, searchable records.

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

- The server owns agent work and admission; the home desktop executes leased turns. Do not move control into the host or renderer.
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
- Keep database schemas in separate domain files, such as authentication, actors, entities, contacts, and CRM.
- Split repositories and tests by domain. Keep test files beside the code they test, with shared fixtures in a test-support module.
- Use index files for public exports, not implementation.

## Performance

- `docs/PERF.md` is a compact guide to shared patterns and lasting performance constraints, not a change log. Read its patterns and the relevant domain before performance work or adding polls, server loops, broad hints or invalidations, or lists with every child row.
- Update it in the same change only when you add or change a shared pattern, a lasting constraint, or a non-obvious trade-off that future work must preserve. Routine optimizations, dependency updates, and removed experiments do not need entries.
- Group decisions by domain. Update or replace the existing decision; do not append dated reports. Use at most five short bullets per decision: rule and reason, key evidence or test path, and any important cost or freshness bound. Keep the file within 200 lines; consolidate before adding.
- Put per-change results in the PR description or commit body: workflow and conditions, metric, before → after, and evidence labeled measured, derived from code, or unverified. Keep full benchmark runs, test totals, temporary paths, deploy checklists, and completed work out of `docs/PERF.md`. Record a rejected idea only when its reason prevents a likely mistake.
- Prove a reduction with a test that states the work budget and the behaviour and fails on the old code. Do not loosen an existing work budget without recording why in `docs/PERF.md`.
- Use the `reducing-physical-work` skill for the method.

## Scripts

- Do not build any part of the app, including `bun run build`, unless the user explicitly asks for a build.
- Do not run evals, including `bun run evals`, without explicit user consent, even when a skill or workflow says to run them.
- Always run scripts from the root `package.json` so their results are cached. Do not run tools with `bunx` or from inside a package unless no root script covers the task.

Run these commands from the repository root:

```sh
bun run lint       # Run type-aware linting and apply fixes.
bun run format     # Format files in place.
bun run typecheck  # Run Bun and workspace type checks.
bun run test       # Run workspace tests.
```

<!-- BEGIN:turborepo-agent-rules -->

# This is NOT the Turborepo you know

Turborepo configuration, task behavior, and CLI commands can vary between installed versions and may differ from your training data. Resolve the `turbo` package from this file's directory or relevant workspace; in monorepos, it may not be visible from the repository root. For example, run `node -p "require.resolve('turbo/package.json')"` from a workspace that depends on `turbo`.

Read `docs/README.md` inside that installed package first, then read the relevant pages from its `docs/` directory before changing Turborepo configuration or commands. Heed deprecation notices. These bundled docs match the installed package version and are available without network access.

This block is written and re-added by `turbo` before repository-scoped commands when an AI agent is detected. In the Turborepo source repository, its template is defined in `crates/turborepo-cli/src/cli/agent_guidance.rs`. Removing the managed block while updates are enabled means a later qualifying invocation will add it again. Set `"agentGuidance": false` in the root `turbo.json` or `turbo.jsonc` to opt out; this does not remove an existing block. Keep the block committed with your work to avoid an uncommitted change on the next agent invocation.
<!-- END:turborepo-agent-rules -->
