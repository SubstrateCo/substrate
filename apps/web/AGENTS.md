# Web application

- Use Vite and TanStack Router file-based routes. Mirror layout hierarchy with route directories, not flattened dot-separated filenames.
- Limit routes to configuration, loading, access checks, redirects, and composition of imported layouts. Routes may pass context, params, search, and loader data to connected containers.
- Group connected containers with their domain views in `src/components/<domain>/`. Containers pass data, resolved capabilities, navigation targets, callbacks, and loading/error states to views. Keep visual state and interaction behavior in views; state that controls queries or application actions may stay in containers.
- Load shared session and application data in the highest common layout and reuse its route context. Do not repeat those loads or session checks; keep resource-specific access checks.
- Use the RPC client in `src/api/` for same-origin backend calls. Better Auth uses its native client protocol under `/api/auth`.
- The server validates untrusted input and derives identity and actor scope. Organization roles do not grant private resource access. Consume resolved levels and shared capability helpers. Settings resource cleanup is separate from normal content, sharing, and membership controls; it must not join the viewer or expose private content.
- Add or change UI primitives in `src/components/ui` with the shadcn CLI. Do not hand-write replacements. Hand-write a primitive only when shadcn has none, as with `Heading`, `Image`, and `Pressable`.
- Use TanStack Query for fetched application state and the shared query-key factory. Include the organization ID in organization-scoped keys and clear private state on sign-out.
- Use Better Auth client APIs for authentication and organization actions. The server owns session and membership checks.
- Require verified email for workspace access and invitation acceptance. Organization owners and admins may invite members; admins cannot invite owners.

## Design

- Follow `DESIGN.md`, the design contract for primitives, shared components, icons, dates, copy, spacing, and motion.
- Compose pages with `PageLayout`, `PageContent`/`PageBody`, and `PageSection` from `@/components/layout/page-layout`. Shared layouts own width, insets, scrolling, and gaps; do not rebuild them per page.
- Use `PageToolbar` from the same module for collection search, with `FilterBar` in `filters` and trailing controls in `actions`. It owns search width, wrapping, and control spacing.
- Before adding or changing guidance in `DESIGN.md`, first check whether ShadCN lint configuration, a custom deterministic lint rule, types, a shared component, or a focused test can enforce it. Prefer enforcement over prose. Keep semantic guidance only when deterministic enforcement is not practical, and remove covered prose when enforcement is added.
- Do not nest cards. A card inside a card, or inside a sheet, dialog, or panel that already frames it, adds borders without adding grouping. Inside a framed surface, lay out lists and groups flat: a title and description, then rows split by dividers, with spacing doing the grouping.
- Do not add CSS files. Change the relevant stylesheet in `src/styles/` only when shared components and existing tokens cannot serve the case, such as styling an external library.
- Use the shared Linear-style `FilterBar` from `src/components/filters` for collection and list filters. Do not substitute plain selects, dropdowns, or segmented controls for filters. Segmented controls can still switch views or modes.
- If a warning is wrong for a case, explain it in `// oxlint-disable-next-line <rule> -- <reason>`. Do not weaken a rule or a primitive to silence it.

## Tests

- Start with a colocated unit test. Run web and contract tests without services with `bun run test:unit`. Cover input variations, state transitions, and cache updates there. Keep only the examples that need a browser in Playwright.
- Skip TanStack Query set/get round trips and default fetch states. Compare scoped keys directly or trigger a product change and check which records refresh.
- Skip Markdown tag checks and lists of domains that Linkify recognizes by default. Cover preview controls, safe links, and exceptions such as filenames.
- Use Playwright in `e2e` only when a real browser and backend are needed to guard:
  - A bug, race, recovery path, or edge case with non-obvious logic, such as stale caches, lost drafts, out-of-order responses, duplicate sends, or broken history.
  - A UI access boundary: permissions, organization isolation, sharing/revocation, sign-out, or removal of private content.
  - A critical flow: sign-in, onboarding, invitations, or persistence/sync between users.
  - A work budget, measured with `e2e/test-support/measurement`.
- Do not add E2E tests for plain CRUD, filter, or settings-save happy paths; render/text checks; screen tours; duplicate coverage; or viewport, theme, and layout audits. Check accessibility, layout, and desktop rendering manually in Electron. A layout regression belongs in E2E only if it loses the user's place or work.
- Name each E2E test after the failure it prevents and keep one concern per test. Do not attach unrelated render or layout assertions.
- Keep screenshot capture out of committed E2E tests. For temporary debugging or requested screenshots, use an untracked spec and remove it after capture.
- Do not assert against rendered HTML strings or HTML snapshots, including markup substring checks.
- Keep non-UI rules and cache logic in unit tests. Put HTTP security and permission matrices in `apps/server/integration`, not in long UI journeys or viewport loops.

## Connected workflows

- Give shareable records stable, organization-aware navigation targets that resolve the intended record and enforce access.
- Use structured entity references for supported internal mentions.
- Expose useful forward links and backlinks through existing domain UI.
- Confirm actions that expand access, especially across organizations.
- Do not leak inaccessible metadata through labels, previews, autocomplete, backlinks, or counts.
- After mutations, invalidate all affected queries, including relationship and detail queries, not just the originating feature's list.

## Agent work

- Show agent work and approvals only to the agent's owner. Other members who can open a conversation see only a read-only presence of agents working there: the agent, and whether it works or waits, from the `presence` field of the conversation-work read. Never show them activity, controls, transcripts, requests, the queue or errors.
- Read and change agent work over HTTP on every device: activity, conversation work, turn summaries, routines, Needs you, and every command. Realtime `agent-work` hints refresh the server keys.
- Read transcripts, homed agents, memory, harnesses and MCP connections through `DeviceConnectionManager` and the Device API on every device. Electron supplies local daemon discovery through `substrateLocalDevice`; it has no agent data bridge. Keep device query keys scoped by platform, owner, organization and execution device, apart from server keys.
- Verify the device descriptor before redeeming any grant or local bootstrap token. Route turn history by its recorded execution device, and show offline history as unavailable rather than reading another device.
- Resume transcript reads from the committed sequence and paginate to completion; SSE hints invalidate reads instead of becoming execution state. Preserve harness model/auth, readiness, skills and MCP invalidations. Clear private device caches and close streams on account, organization grant or device revocation.
- Place work under its outputs, then under its newest accessible source message. Work without an anchor appears only in the Agents app.
- Notify only for Needs-you items, not for working, finished, quiet, or routine progress.
- Show records the viewer cannot open as placeholders, such as "A conversation you can't open". Never show their names.
