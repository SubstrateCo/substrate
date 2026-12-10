# Performance constraints and patterns

This is a guide for future changes, not a performance change log.
Read the patterns and the relevant domain. Code and budget tests define current behavior;
the constraints below explain choices that are easy to undo by mistake.

## Maintenance

- Update this file only for a shared pattern, lasting constraint, or non-obvious trade-off.
- Group by domain and replace superseded decisions. Do not append dated change reports.
- Use at most five short bullets per decision. Keep this file within 200 lines.
- Put change-specific before/after results in the PR description or commit body, not here.
- Git retains previous reports. Historical measurements are not current whole-app baselines.

## Patterns to follow

### Requests and database work

- Reuse facts within their validity boundary. Do not remove a write's transactional access recheck.
- Use `RETURNING` or pass a known record forward instead of reading the write again.
- Use record-ID access probes, with the type when known, rather than building the whole visible set.
- Batch writes by kind of change, not one statement per row.
- Use guarded writes (`IS DISTINCT FROM`); no changed row means no change hint.
- Read one extra row for pagination instead of running a second existence query.
- Put counts in lists and load children on demand. Do not move an equal amount of work into another layer.
- Check foreign-key delete scans. Add child-key-leading indexes where measured work warrants them.
- Keep the indexed column bare in `ORDER BY`; put cursor expressions in the predicate.
- Run audited read-only MCP tools on the read-only pool. Audit handlers for hidden writes first.

### Realtime and caches

- Scope hints by audience, record, and changed aspect. Avoid whole-prefix invalidation.
- Use the write response or an optimistic patch for the writer; avoid a duplicate read alongside the live hint.
- Patch named rows with explicit full-read fallbacks for missing rows, races, or failed reads.
- Collect readers before deleting a record: its entity audience cannot resolve after deletion.
- Prove hint coverage before treating queries as fresh while live. Include new write methods in coverage tests.
- Suppress fallback polls only while realtime is synced and receiving liveness signals, not merely connected.
- Resume from a cursor only when replay proves coverage; otherwise do a full resync.
- A secondary window needs its own fresh subscription response and source liveness.

### Background and renderer work

- Prefer write-triggered wakes and a one-shot timer to the next due time, with a slow recovery backstop.
- Probe read-only before opening a transaction when most runs have nothing due.
- For known-time changes, schedule one refetch. Map server deadlines with `serverNow`, not the client clock alone.
- Keep frequent clocks in small leaves; wake large views only at their next visible change.
- Fix React Compiler bail-outs before adding manual memoization. Measure renders on compiled code.
- Use the existing realtime connection for viewing leases; batch server renewals across held views.

## Evidence and regression checks

- Define the workflow, data size, cache state, preserved behavior, and unit of work.
- Label evidence **measured**, **derived from code**, or **unverified**. Unknown is not zero.
- Test behavior and the work budget together; where practical, show the test fails on the old code.
- Preserve budget tests. Explain any relaxed budget here with its conditions and reason.
- Statement counts include transaction control; query counts exclude it. Neither proves bounded scan work.
- Use multiple data sizes for growth claims. Validate Electron-specific claims in Electron.
- Method: `.opencode/skills/reducing-physical-work`; database counters: `packages/database/src/measurement.ts`.

## Server requests and identity

- The workspace scope budget is **1 cold / 0 warm workspace statements** before the handler, with session lookup reuse. Billing facts ride the same query. Evidence: `apps/server/src/shared/scope/request-work.test.ts`.
- Session cache reuse requires the full cookie header to match, not just the token. Organization switching can otherwise reuse the old document's organization. Evidence: `apps/server/src/auth/session-cache.test.ts`.
- Session/workspace caches have **60 s / 30 s** bounds. Only identity-changing hints clear them; record-level grant hints must not flush every member's identity cache. Writes still check access inside their transaction.
- Socket identity rechecks have a **5-minute** recovery backstop. Membership changes must hint the affected user; an unrelated record hint is not a revocation recovery mechanism. See `apps/server/src/shared/workspace-changes.ts`.
- Do not cache device membership checks without a transactional write recheck, or memoize access across an MCP call that can change permissions.
- Analytics collect typed facts with committed effects; never await capture, identification, or analytics-only reads on the mutation path. Message enrichment uses one background read per message and none without `POSTHOG_API_KEY`; identity caches hold at most 10,000 users and organizations each. Delivery is best-effort, not a durable outbox. Evidence: `apps/server/src/integrations/posthog/analytics.test.ts` and `packages/database/src/features/messaging/messages/analytics.test.ts`.
- The read-only MCP pool adds up to a quarter of the main pool, clamped to **1–4 connections per instance**, and closes idle connections after 60 s. Include it in the PostgreSQL connection budget.

## Realtime, client caches, and messaging

- API compatibility adds one public GET per cold renderer load and wake, before business requests, and uses existing ready/heartbeat frames, not a version poll. Each business request carries its protocol; incompatible requests do no session or business work. Cold-load and focus budgets include this required admission check in `apps/web/e2e/workspace/request-budget.spec.ts`. Evidence: `apps/server/src/compatibility.test.ts` and `packages/contracts/src/realtime/connection.test.ts`.
- Resume history is bounded and instance-local. Replay checks access again; unknown, incomplete, or oversized history requires a full read. Do not add a publish-time Valkey history just to save reconnect reads without measuring the cost.
- Returning to a still-live window avoids a full refresh until the last full read is **60 minutes** old. This relies on hint coverage, heartbeat health, and resync. See `apps/web/src/queries/realtime/sync/resume.test.ts`.
- A meeting relay proves coverage for the meeting window's own reads. The source window being synced is not enough. See `apps/web/src/lib/realtime/relay.ts`.
- Keep the outbox write in the mutation transaction. Publishing first or writing only after publish failure loses hints on a crash. The relay's **5-minute backstop** accepts that delay for a crash-stranded hint.
- A hint racing the first HTTP read can cause one extra read. Avoiding it needs a shared commit watermark across reads and hints; a resume cursor alone cannot prove the read covered the write.
- Live viewing leases replace **2 HTTP renewals per viewer-minute** with **6 batched statements per instance-minute** while views are held (measured). Evidence: `packages/database/src/features/messaging/read-state/held-views.test.ts` and `apps/server/src/v1/realtime/hub.test.ts`.
- Viewing leases remain per person, not per device. One device can end another's lease. After lost liveness, messages can remain marked read for about **45 s**; a clean socket close ends the lease. Keep the disconnected HTTP fallback.
- Own-reaction echo suppression must match message, actor, and emoji and consume only one echo. Another device's toggle must still read.
- Sidebar fractional ordering normally writes one moved row. Unkeyed rows and equal-key repair can write more; concurrent equal keys use creation order until repaired. Evidence: `packages/database/src/features/messaging/sidebar/sidebar.test.ts`.
- Infinite-list refreshes need care: discarding pages can hide history, and refetching only page one can break cursors when insertions shift later pages.

## Server background work and retention

- Shared wake mechanism: `apps/server/src/shared/wake-loop.ts`. Cross-instance hints wake meetings and lease sweeps; other loops can rely on the local wake plus the recovery backstop.
- Calendar sync uses a scoped Effect fiber. Closing its scope discards pending wakes and drains the active batch; it does not cancel provider or database work. Preserve the next-due timer, **1-second** overdue guard and **5-minute** backstop. Evidence: `apps/server/src/v1/calendar/sync.test.ts` and `sync-loop.test.ts`.
- Calendar-sync repository writes wait for PostgreSQL to commit or roll back before reporting interruption. Do not detach an in-flight write: cancellation can leave a committed result whose hints must remain in the durable outbox. Evidence: `packages/database/src/features/calendar/sync-repository.test.ts`.
- Web Push uses a scoped Effect fiber: drain the active flush, discard wakes, and stop admitting agent queue work on close. Keep the **10-batch** cap, **1-second** backlog guard, **5-minute** backstop and earliest retry across unrelated wakes. Idle delivery costs **12 queries / 10 minutes**; retries may resend to devices already reached. Evidence: `apps/server/src/v1/notifications/push{,-loop,-worker}.test.ts`.
- Backstops trade idle work for recovery delay. A due-time timer does not replace recovery after a missed hint or process crash.
- Session pruning keeps expired sessions for a day and deletes bounded batches. **Remove this prune if Better Auth's `preserveSessionInDatabase` is enabled.** No expiry index was justified by the historical 540-buffer, roughly 2 ms hourly scan.
- Request-ledger retention is **30 days**, retaining pending proposals. Ended meeting transport rows stay for a day after cleanup; server agent work history is not pruned.
- Local turn transcripts are pruned after **90 days**, but live/unfinished turns and each agent's newest turn stay. Keeping the newest prevents SQLite rowid reuse from moving transcript and memory cursors backward.
- Local transcript/cursor caches assume one store writer per account database. Do not add another writer without revisiting that assumption.

### Meeting usage analytics

- Run the Railway function daily at **02:00 UTC**, after a full UTC day of provider settling. Do not add an API-server analytics timer; keep the Cloudflare analytics token on the function only.
- A settled day costs **1 SFU query**, plus **1 TURN total and 1 TURN query per organization** when configured. Catch-up is capped at seven days per invocation; an idle invocation makes no provider requests. Evidence: `.railway/functions/meeting-usage.test.ts`.
- Preserve session-to-organization attribution after live media cleanup. Advance the leased cursor and delete ended mappings only after PostHog acknowledges every event. Failure retains attribution; stable event UUIDs make retries deduplicable.
- Emit organization/service usage and account reconciliation separately, in batches of at most **500 events**, with UTC `usage_start`/`usage_end` bounds. Personless events use `organization_id` for breakdowns, not native group counts. SFU/TURN estimates may overlap; never sum them as invoice charges. Sampling and attribution gaps stay visible.
- The function is a single source file with native Bun SQL/fetch and no public endpoint. Its PostgreSQL tests are in `packages/database/src/features/meetings/usage.test.ts`; Railway source-size and dependency constraints are tested in `.railway/railway.test.ts`.

## Agent host and subscriptions

- With live realtime, host reconciliation uses a **120 s busy / 5-minute idle** backstop; without it, 30 s. Lost steering or work hints can wait for those backstops. Do not shorten them without measuring the idle cost.
- Native harnesses own automatic context compaction. Do not infer a compaction policy from token thresholds, missing usage, turn counts, or slash-command support. Host lifecycle regressions: `packages/agent-host/src/runtime/lifecycle.test.ts`.
- Context-usage updates do not write a transcript row each time; the finished attempt carries its latest usage. Compaction lifecycle events still need ordered persistence.
- Memory reviews batch background evidence rather than launching after every quiet check. Owner evidence uses 5 idle minutes; work-bearing/background batches use 15/30 minutes; unreviewed evidence has a 2-hour maximum wait once not busy. Evidence: `packages/agent-host/src/runtime/memory/reflection-timing.test.ts`.
- Reflection eligibility returns no transcript bodies. Its **3 SQLite statements** do not prove unchanged scan cost: structured-event probes add reads. Evidence: `packages/client-storage/src/agent-work/turns/events.test.ts`.
- Subscription limits use batching and per-subscription burst refill, not a daily turn cap. Removing the cap intentionally permits more background turns; do not restore it as an optimization.
- Thread filters discard unrelated messages before admission. Conversation batches are per watched thread, not report destination: roots collect for 10 s of quiet (1-minute cap), replies for 60 s (3-minute cap). Evidence: `packages/database/src/features/agent-work/subscriptions/events/conversation-batches.test.ts`.
- Automatic follows have **50 slots per agent including paused rows**, a 14-day human-engagement lease, and eviction by least recent human engagement. Agent replies do not renew them. Manual follows retain separate persistence.
- Automatic-follow expiry uses the existing hourly prune, not another loop. Its batch budget is **9 statements** for two expired follows and their queued batches; the earlier 7-statement budget was relaxed to release subscription locks before queue locks and avoid opposite claim lock order. Evidence: `packages/database/src/features/agent-work/subscriptions/automatic.test.ts`.

## Meetings and media

- Retain established publications with generated silence/black when muted; initially muted sources allocate no publication. Closing the transport-bearing publication can replace the whole peer connection.
- Retained mute costs bounded SFU/RTP work. `replaceTrack(null)` or permanently disabled audio is not equivalent: Cloudflare can collect tracks after 30 s without media. Evidence: `apps/web/e2e/meetings/meeting-toggle.spec.ts`.
- Keep the in-call **15 s snapshot poll**: it detects a call ending when signaling stalls. A heartbeat and snapshot poll are not automatically redundant.
- Meeting reads scope people to call participants and ring parties, not every channel member. During the initial 30 s ring window, eligible targets can still widen that read to the channel.
- Human call presence comes from live meeting endpoints, with start/end hints, not a second lease renewed on every heartbeat. A crashed client can show in a call until the 20 s endpoint lifetime plus up to 5 s sweep.
- Join cleans up only the caller's endpoints retired by that admission, never the whole call. Other pending provider cleanup stays with the existing sweeper; an unrelated SFU or TURN failure must not block a new connection. Evidence: `apps/server/src/v1/meetings/service-cleanup.test.ts`.
- Agent conversation presence hints only lifecycle changes, not activity text. Broadcasting activity can fan out every 2 s per running turn. Evidence: `packages/database/src/features/agent-work/presence/presence.test.ts`.

## Storage, deletion, and indexes

- Storage quota uses one transactional counter per organization, not a sum over every file on upload. Historical measured reads: **345/2,069 buffers → 3/3** at 20,000/100,000 files. Evidence: `packages/database/src/core/storage/quota.test.ts`.
- The counter serializes completions within an organization. Every stored-file insert/delete must charge/release it; bypass paths drift, and there is no reconciliation job. Quota enforcement at completion can reject bytes already uploaded temporarily.
- Organization purge uses bounded, separately committed deletes and entity leaves before parents. Avoid one organization-wide cascade transaction or a fixed entity-type ordering. Evidence: `packages/database/src/features/organization-purge/purge.test.ts`.
- Record object keys before deleting their rows so existing storage cleanup can retry. Unreferenced objects under organization prefixes depend on the purge's prefix scan.
- Delete-path indexes lead with the checked child-key columns. Group regression evidence in `packages/database/src/schema/foreign-key-work.test.ts`; do not document every index as a separate decision.
- Indexes add write cost and can prevent HOT updates. The task-updated index has that cost; the library index prevents an access-index plan regression. Evidence: `packages/database/src/features/tasks/queries/list-work.test.ts` and `packages/database/src/features/files/library/read-work.test.ts`.
- Plain `CREATE INDEX` inside a migration blocks writes during the build. Time large-table builds on representative data; old pre-launch timings are not evidence for a populated deployment.
- Do not remove thread-root foreign keys or call-version claims as duplicate validation: they protect concurrent writes. Do not drop unused-looking indexes based only on a small test suite's scan counts.

## Billing

- Derive access from billing facts and current time; do not persist a status that becomes stale at trial end. Facts ride existing scope/realtime reads. A cached trial can lock without another query.
- Stripe calls stay outside membership requests and database transactions. A new organization needs no Stripe object or wake until billing setup; its local trial must survive a Stripe outage.
- Billing sync wakes on hints, retries, and a **15-minute backstop**. It probes subscribed billing rows on each wake, including unrelated organization/access hints. This scan grows with subscribed organizations.
- Webhooks re-read Stripe and converge after writes rather than trusting event order or only deduplicating IDs. The extra provider reads protect crossed handlers.
- Reuse applicable open Checkout sessions. Coordinate successor attempts by durable Stripe session IDs, not timestamps or a process mutex. Stripe idempotency keys last only 24 hours.
- A missed trial/period-end webhook is reconciled after a 1-hour grace plus up to 15 minutes while Stripe answers. An owner change with every webhook lost may remain stale until the next billing-page read or period-end recovery.
- Initial delayed payments need invoice expansion: one request remains one request, but up to N invoice objects are added. Do not replace it with N separate reads without evidence.
- Locked-workspace deletion has its own kill switch and due-time loop with a **1-hour backstop**; purge work must not block Stripe sync. A read-only idle probe costs **1 statement / 0 transactions**. Evidence: `apps/server/src/v1/billing/deletion.test.ts`.
- Deletion leases prevent concurrent purges but can expire during a purge longer than an hour. A payment after the final check can race purge; the final deleted-mail retry is memory-only. Late warnings delay deletion, never advance it.

## Renderer and desktop

- Render budgets run on compiled code through `apps/web/src/components/test-support.ts`. Compiler diagnostics alone do not prove a render reduction.
- Keep row/context identities stable. A new message once re-rendered 100 existing rows; the measured budget is now **0 existing-row renders**. Evidence: `apps/web/src/components` message-list render tests.
- The 30-minute query `gcTime` retains memory to avoid repeated reads. The old Chromium sample observed only 5.5 minutes, not a full Electron soak; it cannot establish the full retention cost.
- Image previews use the session's Chromium HTTP cache, privately for 24 hours, with sign-out clearing. A separate main-process disk cache was rejected as duplicate machinery.
- Folded record Activity performs no read. Other sections can wait before first render to avoid layout movement; a discussion can add a serial round trip. Do not describe this as a general first-render speedup.
- Desktop update checks run hourly and at start, pause during sleep/lock, and stop once an update is found. Accept up to an hour to notice a release.

## Follow-up evidence to check before relying on it

These are carried-forward gaps, not a current audit or an implementation queue. Recheck the code first.

- Hint coverage: CRM timelines, clock-driven calendar state, and some agent/meeting views cannot use the general fresh-while-live rule without more evidence.
- Growth: later agent-activity pages refetch together; filtered/sorted table pages refresh on cell edits; the hourly storage anti-join historically grew with every stored file (555 buffers at 20,000 files).
- Unmeasured at scale: conversation lists, Valkey presence, outbox claims, actual muted-media bitrate, and the Stripe probe's subscribed-row scan.
- Native validation: meeting controls/relay, viewing leases across sleep/devices, preview caching across restart/sign-out, and a full 30-minute heap soak need Electron evidence; Chromium checks are not substitutes.
- Some render claims remain code-derived (task lists, CRM cards, workspace frame). Add a route harness before calling them measured.
- Large agent-tool results and repeated per-ID access/parent reads need measurement; reducing output can change tool contracts and needs explicit eval consent.
- Old branch test totals, deploy checklists, and temporary benchmark artifacts were removed. They were historical reports, not proof of current correctness or completed release checks.
