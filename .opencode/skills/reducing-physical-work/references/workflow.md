# Detailed analysis and measurement workflow

Consult the relevant section when discovering hotspots, designing a baseline,
or checking a proposed reduction.

## 1. Analyze: find work worth reducing

### Start from causes and consumers

Identify the application's entry points and shared boundaries: UI actions,
API handlers, database clients, event consumers, scheduled jobs, storage, and
external services. Find existing traces, network captures, query statistics,
profilers, and performance checks before adding instrumentation.

Choose concrete scenarios:

- First load and warm revisit of a common screen or operation.
- One mutation, including the refreshes and events it causes.
- One idle interval, with no user input.
- A large collection or a busy account, to expose growth with data size.
- Reconnect or retry, if the application uses live updates or background sync.

Trace each scenario to the final consumer. For every field, record, request, or
event, ask: **who needs this, when do they need it, and do we already have it?**

```mermaid
flowchart LR
    A[User action or background trigger] --> B[Cache or local state]
    B --> C[Request]
    C --> D[Identity and domain work]
    D --> E[Database or external I/O]
    E --> F[Response and rendering]
    D --> G[Events and invalidation]
    G --> B
```

Follow the loop back through invalidation. A cheap mutation can cause many
expensive reads. Include work after the first visible result, not just startup.

### Search for amplification

Use repository search to locate the project's equivalents of the patterns
below. Trace callers and consumers before calling a match waste.

| Where to look | Signals | What to establish |
| --- | --- | --- |
| Client fetch and cache layer | Poll timers, mount/focus/reconnect fetches, preloads, always-mounted shell/layout subscriptions, shared cache-key prefixes, broad invalidation, multiple cache owners | Which trigger starts each request? Are inactive or unrelated views fetching? Do cache writes already reset poll timers? |
| Request setup and services | Rebuilt context, repeated identity/access resolution, eager repository setup | Is the same fact loaded twice in one operation? Is a later check a necessary freshness boundary? |
| Collection processing | I/O inside loops, async maps, per-item permission or metadata lookups | Does work grow with result count? Does batching bound it? |
| SQL and ORM reads | Wide selections, full child collections, correlated subqueries, repeated per-row expressions, counts for booleans, filtering after hydration | Which rows and columns reach the consumer? What does the actual plan visit? |
| Mutation paths | Read-before-write, read-after-write, unchanged updates, per-row inserts, repeated serialization | Can the write enforce the condition and return the needed result itself? |
| Realtime and jobs | Broad broadcasts, duplicate hints, unscoped global cache resets or peer reauthorization, per-recipient lookups, empty polling, full reconciliation | How many recipients, refreshes, and downstream queries does one change produce? |
| Files and CPU | Rewritten unchanged files, original images used as thumbnails, repeated parse/encode passes, rendering hidden items | Which bytes, allocations, computations, or writes can disappear? |

A single SQL statement can still perform per-row work or evaluate the same
subquery multiple times per row. `Promise.all` can still issue N queries. A UI
projection can still download the full response. A `LIMIT` after a large join
or aggregate may not limit the expensive work.

### Build a work ledger

Record the chain with source locations and observations:

```text
trigger → requests → shared setup → domain queries → rows/bytes → events → refetches
```

Classify each step as **required**, **repeated**, **unused**, **too broad**,
**batchable**, or **unknown**. Treat static analysis as a hypothesis until
measured. Shared query counts that track all requests can reveal repeated setup;
counts that grow with collection size can reveal N+1 work.

Rank candidates by:

1. Frequency × avoidable work per occurrence, in the same units.
2. Amplification with rows, users, subscribers, or repeated actions.
3. Confidence in the evidence and size of the change.

Use a table: `path/trigger | wasted unit | evidence | proposed removal |
expected saving | behavior to preserve`. Do not add bytes and query counts into
one invented score. Prefer a frequent small waste over a rare impressive one
when its total cost is higher.

When frequency is similar, prefer higher causal leverage: eliminating whole
requests, idle loops, and broadcast fan-out first (each removed request removes
network, server, database, payload, and UI work together), then unbounded scans
and N+1 queries, then oversized payloads and unbounded lists, then local I/O or
repeated CPU work (unless it sits on a hot path).

Do not let easy instrumentation bias the ranking: avoid picking minor query-count
wins over larger payload, scan, or media/storage waste merely because statement
counters are already wired. When splitting work across subtasks, slice payload
and contract reductions vertically (contract, database, server, client) rather
than by layer so cross-layer cuts do not get dropped as out of scope.

## 2. Define what will get smaller

State the target before changing code:

> For **[workflow, data size, cache state]**, reduce **[unit per completed
> operation or interval]**, while preserving **[result and freshness]**.

Choose a primary metric and nearby metrics that detect shifted work:

| Target | Primary measurement | Also watch |
| --- | --- | --- |
| Request amplification | Network attempts per action or idle minute | Retries, bytes, server queries, freshness |
| Oversized data | Response bytes and records/fields returned | Follow-up requests, database rows, serialization |
| Database statement amplification | Executed statements per completed operation | Rows/blocks visited, writes, pool wait |
| Database scans | Actual rows × loops, buffer accesses, physical reads | Returned rows, query count, write/index cost |
| Write amplification | Statements, rows changed, file writes, or bytes written | Transaction behavior, events, retries |
| Event fan-out | Messages and recipients per source event | Resulting requests and database work |
| Repeated CPU work | Invocations, processed items, allocations or CPU samples | Memory retained, latency, I/O shifted elsewhere |

Use precise names. Returned rows are not scanned rows. Shared-buffer hits are
not disk reads. Decoded JSON bytes are not compressed wire bytes. Serializing a
database result estimates application data, not database protocol traffic.
Executed statements are not necessarily network round trips; batching and
driver behavior affect protocol exchanges. Measure the transport before
claiming a specific round-trip reduction.
Unavailable measurements are **unknown**, not zero.

## 3. Measure a trustworthy baseline

Use the smallest measurement that answers the question. A targeted trace or
counter often comes before a whole-app load test.

1. Capture at shared execution boundaries: network transport, database driver,
   event delivery, file writes, or the expensive function. Count actual work,
   not only calls to wrappers that may hit a cache.
2. Attribute work to its cause: initial load, navigation, mutation, live event,
   reconnect, poll, retry, or manual refresh. Distinguish one logical fetch from
   its network attempts. Link delayed work without relying on a global mutable
   "current cause".
3. Fix the scenario, data volume and distribution, permissions, cache state,
   concurrency, duration, and runtime settings. Record the code revision.
   Separate setup and warm-up from the measured window.
4. Verify the workflow completed. Missing fixtures, skipped actions, failed
   requests, or stale output cannot count as savings. A successful test-process
   exit alone is insufficient.
5. Save counts and sizes per completed operation, plus totals and failures.
   Use latency percentiles as supporting evidence. Repeat paired runs when
   timing or concurrent workloads are noisy.

State counter exclusions: transaction commands, aborted attempts, native
traffic, or missing response metrics. Freeze source edits and avoid competing
test runs during measurement. If the workload or counting rules change,
establish a new baseline instead of crediting that change as an optimization.

For database hotspots, inspect normalized statement statistics and selected
query plans. In PostgreSQL, examples are `pg_stat_statements` and
`EXPLAIN (ANALYZE, BUFFERS)`; use the equivalent for the installed database.
`ANALYZE` executes the statement, so use an appropriate test environment,
especially for writes. Inspect real parameters, row counts, loops, sorting,
buffer work, and index use.

For whole-app load, use realistic data and activity skew: some accounts,
features, and records are much busier than others. Keep rare-path coverage
separate from normal-frequency load. Synthetic traffic is a model, not proof
of production behavior. Compare equivalent completed work, not just identical
virtual-user settings.

Keep measurement cheap. Do not clone large bodies or serialize every object
just to measure it. Avoid counting client and server observations of the same
request twice. Check instrumentation coverage, including transports that bypass
the main client.

## 4. Remove the cause

Prefer the smallest change that makes measured work disappear:

1. **Eliminate:** remove an unused fetch, duplicate check, no-op write, or
   redundant refresh. On high-frequency empty polls, a fast read-only
   existence check (`LIMIT 1`) before opening a write transaction or resolving
   full context can cut idle work; report the extra indexed probe on the
   non-empty path.
2. **Narrow:** select required fields, filter and page before expensive
   enrichment, restrict event recipients and invalidation targets, split
   colliding cache-key namespaces, and mount heavy shell queries only inside
   opened or active-item children. Materialize repeated per-row SQL expressions
   once. On growing append-only tables, consider a partial index for a small
   active or cleanup subset, and check whether indexed columns mutate on
   hot-path writes.
3. **Reuse:** carry an already resolved fact through the same valid operation;
   use a mutation's authoritative result or `RETURNING` metadata.
4. **Batch:** replace per-item I/O with bounded set-based reads or writes;
   avoid multiplying rows by joining several one-to-many collections.
5. **Defer:** load optional detail only when consumed. Measure the later action
   too; deferral is not elimination when every user still needs the detail.
6. **Cache or precompute:** use only when simpler removal is insufficient.
   Account for fill, invalidation, storage, memory, and refresh work.

Change one causal cluster at a time, then remeasure it.

Preserve access scope, result completeness, ordering, pagination, transaction
semantics, concurrency behavior, errors, and required freshness. Reuse of a
checked fact must stay within its validity boundary; a request-level read may
not replace a check needed inside a write transaction, a helper named "read"
may hide writes or locks, and a rolled-back savepoint invalidates remembered
lock or access facts. Narrowing invalidation must still handle removals,
revocation, reconnect, and out-of-order events; do not suppress realtime
"echoes" by a time window alone. If the proposed saving changes a product
guarantee, state the exact change and obtain the user's decision before
implementing it.

Watch for common reduction traps:

- **Mutation-response cache races:** reusing an authoritative mutation response
  to skip a follow-up read can overwrite a concurrent refresh that completed
  during the mutation. Do not rely on object identity or timestamps alone if
  structural sharing preserves them; track update counts or request generations
  and recheck when concurrent updates occur.
- **Error-precedence pre-checks:** when a duplicate check exists only to return
  access denial before a "not found", "conflict", or "unconfigured" error, move
  the check onto the error branch instead of keeping it on the happy path.
- **Hidden write and sweep invariants:** check whether an unchanged-looking
  write (such as a version bump) serializes concurrent writers, and whether a
  periodic sweep enforces non-time state (such as revocation or deactivated
  accounts) before narrowing it to time deadlines.
- **Conservative scoping:** when scoping server-side cache clears or peer
  reauthorization, fall back conservatively for cross-scope or unknown
  dependencies so access revocation stays intact.

Do not mistake these for demonstrated reductions:

- Parallelizing the same calls or increasing the pool size.
- Combining calls into one query that scans substantially more data.
- Shrinking the response after the database already loaded everything.
- Increasing cache lifetime while silently weakening freshness.
- Debouncing traffic while dropping the last required update.
- Moving work to another process, a background queue, or the next user action.

## 5. Verify and close the loop

Rerun the same workflow and measurement. Check the result is correct and that
adjacent work did not grow enough to cancel the saving. Exercise cold and warm
paths where caching matters, and more than one collection size where growth
matters.

When a regression check is useful, assert meaningful behavior **and** a work
budget at the affected boundary. Examples: opening a populated list keeps
database calls bounded as the list grows; an unrelated event does not refetch a
view; an empty-result path avoids detail hydration. Avoid source-text assertions
and brittle checks of harmless internal call order.

Where practical, run the new budget check against the original code: if it
passes there too, it does not prove the regression is caught. Use the real
runtime for runtime-specific claims; browser tests do not prove native
transport, filesystem, or desktop cache behavior.

If a reduction breaks an existing test, separate an outdated exact work-count
assertion from an intentional behavior contract (such as version increments,
realtime hints, or idempotency records). Verify caller expectations or ask the
user before changing a behavior test.

Report:

| Workflow and conditions | Metric | Before | After | Evidence |
| --- | --- | --- | --- | --- |
| Same scenario and data | Unit per completed operation | Baseline | Rerun | Trace, counter, plan, or test |

Label each claim **measured**, **derived from code**, or **unverified**.
If measurement is blocked, explain the missing evidence and exact next check.
Do not turn a static query-count estimate into a claimed latency improvement.

State what work disappeared, behavior checked, trade-offs, and remaining gaps.
Explicitly retract earlier audit estimates that measurement disproves.
Then choose the next highest-value candidate from the ledger. Stop when the
requested scope or budget is met, or remaining ideas lack evidence; do not keep
adding infrastructure to chase speculative savings.
