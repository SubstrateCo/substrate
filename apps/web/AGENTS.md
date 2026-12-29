# Web

## Data and routing

- Mirror TanStack Router layouts with route directories. Keep routes to loading, access checks, redirects and composition. Load shared session data once in the highest common layout.
- Put containers and views in `src/components/<domain>/`. Containers handle queries, mutations and capabilities. Views own interaction state. Keep presentation here; do not add Storybook or a presentation package.
- Use `src/api/` for same-origin RPC and Better Auth for auth and organization actions. Require verified email for workspace access and invitations. Admins cannot invite owners.
- Use TanStack Query and shared keys. Include organization IDs, invalidate affected lists, details and relationships after writes, and clear private state on sign-out.
- Use resolved resource capabilities. Keep admin cleanup separate from content and membership. Confirm access expansion. Never reveal restricted metadata in previews, counts, autocomplete or backlinks.
- Use structured mentions and stable, organization-aware record targets.

## UI

- Follow [DESIGN.md](DESIGN.md). Prefer shared components, types and lint over adding prose.
- Use the shadcn CLI for `src/components/ui`. Hand-write a primitive only when shadcn lacks it. Follow root approval rules.
- Use existing tokens and components first. Edit `src/styles/` only when necessary. Do not add stylesheets.
- Explain false positives with a narrow `oxlint-disable-next-line` and a reason. Keep the rule and primitive intact.

## Tests

- Unit-test state, cache invalidation and input variants. Skip HTML snapshots and markup substring checks.
- Add Playwright coverage only for a specific failure requiring a browser and backend: races, recovery, private data resurfacing, lost work or a measured work budget. Skip routine CRUD, button visibility and viewport matrices.
- Reuse one representative case per failure. Seed through fixtures or API. Exercise the failing interaction in the UI. Wait for observable results; use the browser clock for timers.
- Check layout and accessibility manually in Electron. Keep screenshot specs temporary and untracked.

## Agent work

- Fetch work and send commands over HTTP. Read transcripts, homed agents, memory, harnesses, and MCP connections through `DeviceConnectionManager` and the Device API (`substrateLocalDevice` supplies local daemon discovery only). Scope device query keys by platform, owner, organization, and execution device apart from server keys.
- Verify the device descriptor before redeeming any grant or local bootstrap token. Route turn history by its recorded execution device, resume transcript reads from the committed sequence, and clear private device caches and streams on account, grant, or device revocation.
- Restrict activity, transcripts, requests and controls to owners. Other conversation readers see only safe `presence`. Replace inaccessible names with placeholders.
- Anchor work to outputs, then the newest accessible source message. Show unanchored work only in Agents. Notify only for Needs you.
