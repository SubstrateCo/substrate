---
name: Reducing physical work
description: >
  Find, measure, and reduce application work: requests, payload bytes, database
  statements and scans, writes, event fan-out, repeated computation, and background
  activity. Use when asked to "reduce physical work", "fetch less data", "reduce
  requests", "find wasted work", or optimize performance by doing less.
---

# Reducing physical work

Make the application do less work for the same useful result.
**Find → define the unit → measure → reduce → verify.**

Follow project instructions and use existing tools. An audit produces ranked
findings; an implementation request continues through changes and verification.
Start with one representative workflow, then expand to related paths.

## 1. Analyze and find candidates

- Trace a user action or background trigger through requests, shared setup,
  database work, response bytes, events, and resulting refetches.
- Inspect first load, warm revisit, one mutation, idle time, and a large
  collection. Include reconnect when relevant.
- Look for repeated context resolution, I/O in loops, oversized reads,
  unused data, broad invalidation, always-mounted shell subscriptions, shared
  cache-key prefixes, hidden consumers, and unchanged writes.
- Ask: **who needs this, when, and do we already have it?**
- Record source locations and classify work as required, repeated, unused,
  too broad, batchable, or unknown.
- Rank by frequency × avoidable work, growth with data size, evidence quality,
  and change size. Keep different units separate.

For the search matrix and tracing method, read
[workflow.md §1](references/workflow.md#1-analyze-find-work-worth-reducing).

## 2. Define and measure

State: “For **this workflow, data size, and cache state**, reduce **this unit
per completed operation**, preserving **this result and freshness**.”

- Choose a primary unit: requests, bytes, statements, scanned rows/buffers,
  writes, delivered events, or repeated computation. Watch adjacent costs.
- Measure actual execution at shared boundaries. Attribute it to its trigger.
- Hold data, workload, runtime, and counting rules fixed. Separate warm-up.
  Confirm operations complete correctly; record exclusions and failures.
- Unknown is not zero. Returned rows are not scanned rows; statement counts
  are not necessarily network round trips; JSON size is not wire traffic.

Before designing instrumentation or a benchmark, read
[workflow.md §§2–3](references/workflow.md#2-define-what-will-get-smaller)
for metric definitions, baseline controls, and query-plan guidance.

## 3. Reduce

Prefer **eliminate → narrow → reuse → batch → defer → cache/precompute**.
Change one causal cluster, then remeasure.

Preserve access, freshness, completeness, ordering, pagination, rollback,
errors, and concurrency behavior. Reuse facts only within their validity
boundary. Ask before changing a product guarantee.

Parallel calls, larger pools, fewer lines, or moving work elsewhere do not
prove a reduction. Neither does fewer SQL statements if scan work grows.
Count cache maintenance and deferred work too.

For reduction techniques and common traps, read
[workflow.md §4](references/workflow.md#4-remove-the-cause).

## 4. Verify and report

Repeat the same measurement and check correct behavior and displaced costs.
Use cold/warm cases or multiple collection sizes where relevant. A regression
check should assert both behavior and a meaningful work budget; where practical,
confirm it fails on the original code. Test the cause (e.g. query growth with
page size), not an incidental statement total. Use measured workflow latency
for speed claims. Validate runtime-specific claims in
that runtime. If a change breaks an existing test, separate an outdated work
budget from an intentional behavior contract; ask before changing the contract.

Report `workflow/conditions | metric | before | after | evidence`.
Label claims **measured**, **derived from code**, or **unverified**.
State what disappeared, trade-offs, remaining gaps, and any audit estimates
disproven by measurement. If blocked, name the missing evidence and next check.
Stop when scope is met or further ideas lack evidence.

For verification pitfalls, consult
[workflow.md §§4–5](references/workflow.md#4-remove-the-cause).
