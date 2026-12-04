---
name: codebase-architecture
description: Trace application entrypoints (REST endpoints first) into high-level pseudo call stacks, check them against layer rules (route → service → database), and plan architecture fixes. Use when the user asks to "analyze our architecture", "check layering", "are routes thin", "find business logic in routes", "database doing validation", "trace this endpoint", "plan an architecture cleanup", "review the permission layer", "where are access checks", "duplicated authorization", or to set up or adapt the architecture scanner or architecture lint rules for a codebase. Works for any language; ships a TS/JS and Python reference scanner.
---

# Codebase architecture

Find where code sits in the wrong layer, show it as a pseudo call stack, and
plan fixes. The work has four parts:

1. **Scan.** A script lists entrypoints, puts files into layers, and maps the
   imports between layers. See [references/scanner.md](references/scanner.md).
2. **Lint.** The project lint enforces the config `rules`: imports, calls,
   and syntax that a layer must not use. In this repository that is
   `tooling/architecture-lint`, which runs in `bun run lint`.
3. **Trace.** You read each selected entrypoint and write a high-level pseudo
   call stack. See [references/call-stack.md](references/call-stack.md).
4. **Judge and fix.** You check each frame against the antipatterns, write
   a work list of findings, and fix them when asked. See
   [references/antipatterns.md](references/antipatterns.md).

```mermaid
flowchart LR
  C[architecture.config.json] --> S[scan script]
  C --> L[architecture lint]
  S -->|entrypoints, layer matrix, cycles| T[trace call stacks]
  L -->|lint findings| J
  T --> J[judge vs antipatterns]
  J --> F[findings]
  F --> P[fix plan]
```

## Layer model

The default model has three main layers. A project config can rename, add, or
split layers, but keep these responsibilities.

| Layer | Owns | Must not |
| --- | --- | --- |
| route (handler, controller, view) | Validate untrusted input. Read request context. Call one service method. Map the result and errors to a response. Remove internal fields from output. | Run queries. Hold business rules. Call vendor SDKs. |
| service (use case, domain) | Business logic, workflows, domain policy, orchestration across repositories and adapters. | Know about HTTP. Build queries. Re-parse transport input. |
| database (repository, data access) | All persistence: queries, transactions, row scoping, row-to-record mapping. | Validate request input. Run workflows. Call non-persistence vendors. Import upper layers. |

Supporting layers: **middleware** (cross-cutting request concerns), **adapter**
(wrappers around vendor SDKs), **contracts** (shared schemas and types),
**composition** (wiring at startup, may import all layers).

Dependencies point down: `route → service → database`. `adapter` and
`contracts` are leaves that the upper layers may use.

### Permission boundary

Authorization is a cross-cutting boundary, not a layer. Each part has one
owner, and every other layer consumes its result:

| Part | Owner | Others must not |
| --- | --- | --- |
| Identity and scope: session, organization membership, active actor, device | middleware | Re-check the session's actor, organization or installation. |
| Record access: container grants, inheritance, workspace-wide access, app gating | one central access layer, in the transaction that reads or writes | Grant private content access from an organization role; build local grant SQL or rank levels. |
| Organization cleanup: root metadata and lifecycle actions, never content or sharing | dedicated resource management boundary, with live human-admin authority | Turn cleanup into `AuthorizedAccess`, create admin grants, or add the admin as a member. |
| Per-type rules: explicit grants or workspace-wide access, parent, app gating | the domain that owns the type, registered in the central registry | Hardcode another domain's types in the central layer. |
| Role policy: who may invite, who administers settings | contracts, shared by server and clients | Parse roles in routes, services or components. |
| Capabilities shown in a UI | the server's resolved level or flags, plus one shared contracts helper | Re-derive "can edit" from a raw level or role in each client. |

```mermaid
flowchart LR
  MW[middleware: identity + scope] --> SVC[service]
  SVC --> DB[repository]
  DB --> ACL[central access layer]
  REG[domain rules in contracts] --> ACL
  ACL -->|level, flags| API[response]
  API --> CAP[contracts capability helper] --> UI[client views]
```

HTTP middleware cannot do record access: it does not know which record a
request reaches, and the check must run in the write's transaction. Keep
middleware to identity and scope.

In this repository:
- **Middleware:** `apps/server/src/shared/scope/scope.ts`.
- **Central access layer:** `RepositoryContext` in `packages/database/src/core/repository-context.ts`, which builds on `core/permissions/`.
- **Domain rules:** `packages/contracts/src/<domain>/records.ts`, composed by `packages/contracts/src/records/registry.ts`.
- **Shared helpers:** `packages/contracts/src/access/` for capabilities and `packages/contracts/src/auth/roles.ts` for role policy.
- **Cleanup:** `packages/database/src/features/resources/repository.ts` lists only root identity, type, name and archived state. Writes use `RepositoryContext.requireResourceManagement(id, type)` in the transaction; project and CRM actions reuse domain lifecycle functions. This claim advances the container version, but returns no content permission. Contacts are workspace-wide and retain admin management; calendars, people, DMs and agent DMs are not cleanup resources.
- **Separate models:** messaging reads use public visibility or live approved membership; record discussions inherit their record's access. `canManage` means resource ownership; `canCleanUp` permits host-admin deletion without reading. Cross-organization approval remains separate from individual membership. Agents use their owner's resource grants and never organization cleanup.
- **Join UI:** use `canJoin` from messaging contracts. Only unjoined public channels offer self-join. Mentions are references, not invitations.

Judge permission frames against the P rules in
[references/antipatterns.md](references/antipatterns.md).

## Workflow

### 0. Scope

Settle what to analyze before you start: all entrypoints, one domain (for
example `/api/invoices`), or one endpoint. Settle the output too: a work
list only, or the fixes too. Default: one domain, work list only.

### 1. Config

Look for `architecture.config.json` at the repository root, or use the path
the user gives.

- **Found:** use it. Read the project's agent instructions (for example
  `AGENTS.md`) too. Project rules override the defaults in this skill.
- **Missing:** bootstrap it. Follow "Bootstrap a codebase" in
  [references/scanner.md](references/scanner.md). Show the user the layer
  table and dependency matrix. Get their confirmation before you continue.

### 2. Scan

Run the scanner from the repository root:

```sh
bun <skill-dir>/scripts/scan.ts --config architecture.config.json [--entry /api/invoices] [--json]
```

Node: `node <skill-dir>/scripts/scan.ts` (23.6 or later), or add
`--experimental-strip-types` on 22.x. If the project has its own scanner (the
`scanner` field in the config, or a script that the project instructions
name), run that one instead. Every scanner must emit the contract in
[references/scanner.md](references/scanner.md).

Read the output in this order:

1. **Unlayered files.** If many files are unlayered, fix the config before
   you continue.
2. **Layer dependencies and cycles.** Any upward edge is a lead, for example
   `database -> service`. The lint reports the edges that break a
   `mayImport` list as X3.
3. **Entrypoints.** These are the stacks to trace.

Then run the lint on the scope, and keep the `architecture/*` findings:

```sh
bunx oxlint apps/server/src/v1/invoices
```

Each lint finding names its rule ID, for example `[R3]`. The lint reads the
AST, so strings and comments do not match. A finding is still a lead for the
judge step: a rule cannot tell decoding a stored row from validating a request.
If the project has no architecture lint, the matrix and the read pass are all
you have.

### 3. Trace

For each selected entrypoint, read the route and follow calls down to the
database or vendor boundary. Write the stack in the notation from
[references/call-stack.md](references/call-stack.md).

- Trace a whole domain at a time. Endpoints in one route file share most
  frames.
- For more than about 15 endpoints, split them by route file across
  subagents, if you have them. Give each subagent the paths to
  `call-stack.md` and `antipatterns.md` and the config, and ask for stacks
  and findings in those formats.
- Keep stacks high level: one frame per layer crossing. Do not trace into
  SQL, framework internals, or same-layer helpers.
- Mark every authorization check with an `authz` frame, wherever it runs:
  scope middleware, the central access call, a feature's own check, or a
  client's capability decision. Two `authz` frames that check the same fact
  are a P2 lead.

### 4. Judge

Check every frame against [references/antipatterns.md](references/antipatterns.md).

- Confirm or drop each lint finding by reading the code at that line.
- Add the violations that only reading can find: every rule marked
  `Detect: read` or `lint+read` in the antipatterns file.
- When a lint finding is a correct, deliberate pattern, do not report it.
  Propose a config `exceptions` entry with a one-line reason.
- For permissions, also run the P-rule searches in the antipatterns file
  across the scope, including web and mobile clients. Permission drift is
  usually between files that no single stack visits.

### 5. Report and fix

The reader of your output is an agent that will fix the findings. Give it a
work list. There is no fixed template. Do not add summaries, tables, or
prose that the fixer does not need.

Each finding must carry:

- the location, as `file:line`;
- the rule ID;
- the concrete thing that is wrong: a call, branch, import, or field, not a
  category;
- the replacement: the target layer and the function or method that should
  own the code.

Group the findings by root cause, not by file. One service that takes the
HTTP context can cause findings in three routes; that is one fix. Add a
call stack or a stack diff only where it makes a fix clearer. Give clean
endpoints as a count.

Order the work so that each step compiles and passes tests: lower-layer
primitives first (repository method, adapter), then the service method,
then the thin route. Name the behavior that must stay the same: status
codes, error mapping, output shape. Flag changes that deployed clients or
other API consumers would see.

If the user asked only for analysis, stop after the work list. Otherwise
fix the findings in that order, one root cause at a time, and run the
project checks after each one.

## Boundaries

- Scope: layer placement, dependency direction, and where permission rules
  live. Correctness, security, and performance are out of scope. When a
  `sanitize` or P finding also leaks data or lets a request through, say so
  in one extra line.
- Do not report style or naming issues unless they hide a layer, for
  example a repository named `*Service`.
- Do not force the default model on a codebase that has a different one,
  such as hexagonal, CQRS, or framework conventions. Map its layers in the
  config and judge against that config.
