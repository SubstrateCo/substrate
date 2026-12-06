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

- The server owns agent control: sessions, work items (the queue), turns and their leases, routines, requests, and agent status, which it derives on read. The owner's home desktop is the agent host (`packages/agent-host`, wired into Electron by `apps/desktop`): it claims leased turns over `/api/v1/agent-work/host/*`, runs them in native harness sessions, and reports progress and ends. The host keeps only native sessions, turn runs, transcripts, handoffs, agent memory, skills, and MCP servers locally. The host never decides what work exists. Other devices read and command agent work over HTTP.
- Admission decides every work item, including host-submitted ones (`decideAdmission` in `packages/database/src/features/agent-work/admission/admission.ts`). Only the owner wakes their agent: owner messages, owner answers and approvals, owner-approved routines, and the owner making the agent responsible for a record. Other people's thread messages become passive context that never starts a turn, and agent-written messages never wake an agent.
- Agents publish only through `reply`. A call to a tool with `approval: "owner"` does not run at once: the server stores it as a proposal for the owner and returns `APPROVAL_PENDING`. Assistant text outside tools is the owner-only transcript. A turn with nothing useful to say ends quietly.
- Change agent-work statuses only through a machine event's compare-and-set (`packages/contracts/src/agent-work/machines/`): match the event's `from` states in the `WHERE` clause and write its `to` state. Add a new transition to the machine table first.
- Every agent-work trigger needs an entry in `packages/contracts/src/agent-work/triggers/registry.ts`. The registry alone chooses an item's lane; callers never choose one.
- The host attaches a `TurnContext` (`{ turnId, attempt }`) to every MCP call. The model never supplies it. The server loads the turn and uses it only while it is live, in that attempt, and leased by the caller's device, which is the agent's home; everything else comes from the server's turn and session rows.
- Runtime rules for agents live in `packages/contracts/src/agent-tools/policy.ts`. Bump `POLICY_VERSION` with every change to that text, and describe the change in `policyChanges`: open sessions keep their context and read it in their next turn. Raise `POLICY_ROTATE_BELOW` only when open sessions must rotate to a fresh context.
- Agent memory lives on the home device, in the local store (`packages/client-storage`): scoped entries for the profile, notes, each subscription and each routine. The host delivers it in the managed prefix and the turn envelope, and the agent writes it with the host tools `remember` and `forget`. A `reflect` item, which the host submits and the server admits, runs a memory review in the agent's keeper session (`memory` session kind, own folder, the agent's memory model); only that turn calls `update_memory`. The server stores no memory.
- Load the `mcp-tool-design` skill before you add or change an MCP tool, a tool description, an agent skill, an app guide, the agent instructions or the policy. Measure the change with `bun run evals`, and with `bun run evals:evolution` when it changes what agents keep in memory or what they subscribe to.
- Everything an agent is told about an optional app comes from its app guide (`packages/contracts/src/agent-tools/skills/`). General agent text and core tools name no optional app, so a new app adds a guide and changes nothing else.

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

- `docs/PERF.md` records each performance decision: what changed, why, the conditions, and the numbers before and after. Read it before you do performance work.
- Record new performance work there in the same change. Give the workflow and conditions, the metric, the before and after values, and whether each value is measured by a test or derived from code. Record the trade-off accepted and any idea you rejected, with the reason.
- Before you add a poll, a periodic server loop, a hint without a scope, a broad cache invalidation, or a list that carries every child row, use the pattern in "Patterns to follow" in `docs/PERF.md`.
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
