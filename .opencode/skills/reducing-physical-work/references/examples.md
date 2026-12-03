# Physical-work reduction examples

These patterns are generalized from application optimization sessions. Adapt
them to the project's contracts and measurements. The arrows describe the work
to remove; they are not benchmark promises.

## 1. Trace a refresh storm back to its trigger

**Signal:** one small edit causes reads from many unrelated views.

```text
Before: edit record → broad event → invalidate all lists → many HTTP/SQL reads
After:  edit record → scoped event → refresh affected active data
```

**Find it:** capture initial load, one local edit, one remote edit, an idle
interval, and reconnect. Group requests by cause. Inspect both mutation
invalidation and realtime handlers: removing one can leave the other doing the
same work. Mounted hidden panels can still be active subscribers.

**Measure:** events, recipients, matched cache entries, actual network
attempts, database statements, and response bytes per edit. Marking an inactive
entry stale is not itself a request.

**Reduce:** narrow invalidation by the fields and collections that changed.
Use authoritative mutation results where they contain enough information.
Let hidden views become stale and load when shown, if the freshness contract
permits it.

**Prove:** affected views converge; unrelated views stay quiet; disconnected
local writes still update; access loss clears private data. Do not suppress
"echoes" by a time window alone: a nearby event may carry another user's change.
Keep the refresh that closes a read-before-subscribe gap unless another
mechanism proves no changes were missed.

## 2. Separate summaries from expensive detail

**Signal:** a list transfers full descriptions, member lists, or large cells
although it renders a title, count, and preview.

**Find it:** compare the consumer's fields with the response schema and actual
database projection. Check transport, server serialization, and database result
separately. Removing a field only in the component saves none of those costs.

**Measure:** list body bytes, database result size/rows, and repeated list loads.
Measure the first detail open too.

**Reduce:** return counts, bounded previews, and selected fields. Load full
detail on demand. Filter and page before expensive enrichment where semantics
allow. For structured document columns, project needed keys in the database
only if its extra CPU cost is acceptable.

**Prove:** previews remain useful, omitted data has a reachable detail path,
and pagination and access remain correct. Compare the whole workflow:

```text
expected work = list frequency × summary cost
              + detail-open frequency × detail cost
```

More endpoints can move fewer bytes. Conversely, a narrower projection can
reduce transferred data while making database execution slower; report both.

## 3. Replace per-item hydration with bounded batch work

**Signal:** loading N messages or search results makes N metadata, identity,
attachment, or permission queries.

**Find it:** follow I/O inside loops and async maps, including helpers that
hide queries. Compare one item with many. Also inspect correlated SQL
subqueries: they can repeat work inside one statement.

**Measure:** executed statements per page and actual plan work at several page
sizes. For example, a fixed page query plus per-record hydration behaves like
`Q(N) = setup + N × hydration`; a batch should remove the per-record statements.

**Reduce:** collect distinct IDs, read the required sets in bounded batches,
then assemble by key. Batch authorization through the existing access rules.
Page the base collection before enrichment when that preserves filtering and
ordering. Avoid multiplying rows by joining several one-to-many collections.

**Prove:** results match for empty, single, full, and mixed-access pages.
Check ordering, missing records, duplicates, and cross-scope records. Statement
growth should be bounded by batch count, not item count; rows and buffers must
not explode inside the replacement query.

## 4. Reuse a resolved fact within its validity boundary

**Signal:** middleware resolves identity and membership, then each service
rebuilds the same context. A write rereads metadata already returned by the
database.

**Find it:** list every read, write, lock, and transaction boundary along the
call path. Search non-HTTP callers too. Identify the exact fact each check
establishes and how long it remains valid.

**Measure:** statements for a real read and write, including first-use and
denied paths. Say whether transaction commands and savepoints are counted.

**Reduce:** pass resolved context within that valid scope; use `RETURNING` or
the database equivalent for authoritative write results. Reuse loaded metadata
instead of asking for it again.

**Prove:** keep checks that must be fresh after a lock wait or inside the write
transaction. A function named "read context" may provision a record: removing
its transaction can leave that write committed after a later denial. A rolled
back savepoint can also invalidate remembered lock/access facts. Verify error
selection, rollback, and concurrency, not only successful sequential calls.

## 5. Reduce history-processing and transfer work

**Signal:** an unread count, summary, or existence check repeatedly reads a
large history to return a tiny answer.

**Find it:** inspect the actual plan with representative history and selective
parameters. Look for rows removed by filters, repeated loops, large sorts,
and aggregates performed before narrowing the candidate set.

**Measure:** statements, actual rows × loops, buffers, reads, and output.
A returned-row counter alone cannot establish scan savings.

**Reduce:** constrain to relevant records early; use an existence test for a
boolean; bound input at the decision threshold when an exact count is not
needed. Aggregate in the database rather than transferring IDs merely to
count them. Reuse an appropriate index when the normal plan supports it.
Database-side aggregation can reduce transferred rows without reducing rows
visited. Prove scan savings separately with the plan.

**Prove:** test empty, mostly-read, heavily-unread, and large-history cases.
Inspect the replacement plan: a combined query can scan the same table once
per parent. Forcing index use only proves that a plan is possible, not that it
is normally selected or cheaper.

## 6. Remove no-op writes and their downstream effects

**Signal:** unchanged state rewrites files, updates rows, emits events, or
triggers refreshes.

**Find it:** trace repeated identical input through persistence and event
publication. Check what "unchanged" means after normalization.

**Measure:** actual writes, changed rows, output bytes, emitted events, and
downstream reads. Confirm the baseline is truly a no-op; an input that changes
letter case or a timestamp is a different operation.

**Reduce:** skip identical file content, condition updates on actual change,
and publish only the required effects. For bulk eligibility and insertion,
a set-based `INSERT … SELECT` can avoid per-recipient reads and writes.

**Prove:** missing files are repaired; required durability remains; conflicts,
rollback, and side effects stay correct. An unchanged read position may still
need to clear a late notification, so "same primary value" does not prove the
whole operation is unnecessary.

## 7. Verify the real cache and transport

**Signal:** every revisit downloads the same media or reloads every available
catalog although the user selected only one.

**Find it:** trace the actual transport and cache owner, including native
bridges, custom protocols, proxies, and direct storage downloads.

**Measure:** cold load, warm revisit, invalidation, and account switch. Count
requests and bytes at the real boundary. Distinguish application-cache reuse,
HTTP revalidation, and an actual network transfer.

**Reduce:** fetch only the selected catalog; request appropriately sized
thumbnails; use the existing cache where its validity rules fit.

**Prove:** freshness and account isolation hold in the runtime that serves the
data. Cache headers do not prove a hit: a native bridge may bypass the browser
cache entirely. A thumbnail may reduce bytes even when revisits still transfer
it; claim only the measured benefit.

## 8. Treat unused indexes as candidates, not deletion orders

**Signal:** indexes incur storage and write maintenance but show no observed
reads.

**Find it:** combine index definitions, constraint ownership, query inventory,
plans, and usage counters from representative data. Cover rare maintenance,
deletion, and recovery paths separately.

**Measure:** read plans, index size, write cost, and the observation window.
Zero scans on empty or tiny tables say little about production usefulness.
Sequential scans can be correct when much of a table is needed.

**Reduce:** remove a proven redundant index only after checking the read/write
trade-off and following the project's schema-change process.

**Prove:** preserve constraints and affected read/delete behavior at realistic
volume. Wider prefix indexes are not automatically equivalent replacements.
Report "not exercised" separately from "removal candidate".

## 9. Find work that grows while the user does nothing

**Signal:** idle requests, empty job scans, or per-connection checks grow with
open windows, subscribers, or worker replicas.

**Find it:** inventory timers, subscriptions, reconciliation, and background
jobs. Capture an idle interval and then one relevant event. Trace each wake-up
through its downstream work.

**Measure:** wake-ups, queries, messages, and bytes per idle minute and per
event. Hold useful activity constant while varying unrelated subscribers or
workers. Separate necessary time-based transitions from duplicate observation.

**Reduce:** scope delivery, share equivalent reads within their valid scope,
or avoid polling when no consumer needs the result. Use known deadlines or
events where they cover the trigger; retain the recovery mechanism needed for
missed events.

**Prove:** scheduled state changes still happen, hidden views catch up when
shown, and disconnects or missed events recover within the required bound.
Revocation must still take effect on time. A longer polling interval buys less
work by delaying detection; report that trade-off rather than claiming the
same behavior.
