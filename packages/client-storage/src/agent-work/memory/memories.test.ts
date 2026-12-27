import { memoryLimits, type MemoryScope } from "@substrate/contracts/agent-work";

import { openLocalDatabase, serialTransactions, type RunTransaction } from "../../database.ts";
import { memories } from "../../schema/index.ts";
import { AgentWorkStore } from "../store.ts";
import { openTestStore } from "../test-support.ts";
import { memoryRepository } from "./memories.ts";
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { and, eq } from "drizzle-orm";
import { rejects } from "node:assert/strict";

let fixture: Awaited<ReturnType<typeof openTestStore>>;
const now = Date.parse("2026-11-30T12:00:00Z");
const origin = { turnId: "turn", conversationId: "conversation", threadId: "thread" };
const owner = { turnId: null, conversationId: null, threadId: null };
beforeEach(async () => {
  fixture = await openTestStore();
});
afterEach(() => fixture.cleanup());

async function add(scope: MemoryScope, text = "Keep this", expiresAt?: string) {
  const result = await fixture.store.memories.apply(
    "org",
    "agent",
    [{ op: "add", scope, text, expiresAt }],
    origin,
    now,
  );
  return result.createdIds[0]!;
}
const list = (scopes?: MemoryScope[], at = now) =>
  fixture.store.memories.list("org", "agent", scopes, at);

test("owner inputs from the same turn keep separate provenance through a correction", async () => {
  const first = { inputId: crypto.randomUUID(), memoryId: null, ...origin, private: true };
  const second = { ...first, inputId: crypto.randomUUID(), private: false };
  const saved = await fixture.store.memories.apply(
    "org",
    "agent",
    [{ op: "add", scope: { kind: "profile" }, text: "Use Friday.", provenance: [first] }],
    origin,
    now,
  );
  await fixture.store.memories.apply(
    "org",
    "agent",
    [{ op: "replace", id: saved.createdIds[0]!, text: "Use Monday.", provenance: [second] }],
    origin,
    now + 1,
  );
  const entries = await list(undefined, now + 1);
  expect(entries[0]!.sources).toEqual([first, second]);
  expect(entries[0]!.originPrivate).toBe(true);
});

test("review mutations and a replay receipt commit together, including across store restart", async () => {
  const run = {
    turnId: "review",
    attempt: 1,
    sessionId: "memory",
    userAgentId: "agent",
    epoch: 0,
    envelope: "",
    prefixHash: "",
    memoryCursor: null,
  };
  await fixture.store.turnRuns.begin("org", run, now);
  const review = { ...run, through: "42" };
  const operations = [{ op: "add" as const, scope: { kind: "notes" as const }, text: "Pending." }];
  const expected = await list();
  expect(await fixture.store.memoryReflections.get("org", "agent")).toBeUndefined();
  const saved = await fixture.store.memories.apply(
    "org",
    "agent",
    operations,
    origin,
    now,
    expected,
    review,
  );
  expect(await fixture.store.memoryReflections.get("org", "agent")).toMatchObject({
    through: "42",
  });
  const reopened = await AgentWorkStore.open(fixture.path);
  try {
    expect(await reopened.memories.reviewCommit("org", "agent", run.turnId)).toMatchObject({
      through: "42",
      applied: 1,
    });
    expect(await reopened.memories.reviewCommit("other", "agent", run.turnId)).toBeUndefined();
    expect(await reopened.memories.reviewCommit("org", "other", run.turnId)).toBeUndefined();
    const replayed = await reopened.memories.apply(
      "org",
      "agent",
      operations,
      origin,
      now + 1,
      expected,
      review,
    );
    expect(replayed).toEqual(saved);
    expect(await list()).toHaveLength(1);
    await rejects(
      reopened.memories.apply("org", "agent", [], origin, now + 1, expected, review),
      /already committed/,
    );
  } finally {
    reopened.close();
  }
});

test("consolidation preserves every source and privacy and rejects mixed or stale rules", async () => {
  const expiresAt = new Date(now + 60_000).toISOString();
  const sources = [true, false].map((privateSource) => ({
    inputId: crypto.randomUUID(),
    memoryId: null,
    ...origin,
    private: privateSource,
  }));
  const ids: string[] = [];
  for (const source of sources) {
    const saved = await fixture.store.memories.apply(
      "org",
      "agent",
      [
        {
          op: "add",
          scope: { kind: "profile" },
          text: "Use concise answers.",
          expiresAt,
          provenance: [source],
        },
      ],
      origin,
      now,
    );
    ids.push(saved.createdIds[0]!);
  }
  const before = await list();
  await fixture.store.memories.apply(
    "org",
    "agent",
    [{ op: "consolidate", ids, text: "Use concise answers." }],
    owner,
    now + 1,
    before,
  );
  const [merged] = await list(undefined, now + 1);
  expect(merged).toMatchObject({ scope: { kind: "profile" }, originPrivate: true, expiresAt });
  for (const source of sources) expect(merged!.sources).toContainEqual(source);
  expect(
    merged!.sources.filter((source) => source.memoryId).map((source) => source.memoryId),
  ).toEqual(ids);
  const note = await add({ kind: "notes" });
  await rejects(
    fixture.store.memories.apply(
      "org",
      "agent",
      [{ op: "consolidate", ids: [merged!.id, note], text: "Invalid." }],
      owner,
      now + 2,
      await list(undefined, now + 2),
    ),
    /profile/,
  );
  await rejects(
    fixture.store.memories.apply(
      "org",
      "agent",
      [{ op: "consolidate", ids, text: "Stale." }],
      owner,
      now + 2,
      before,
    ),
    /changed since/,
  );
});

test("cached scopes expire at their last memory deadline without a write", async () => {
  const scope = { kind: "routine" as const, id: crypto.randomUUID() };
  await add(scope, "expires", new Date(now + 60000).toISOString());
  const refs = (at: number) => fixture.store.memories.scopedRefs("org", ["agent"], at);
  expect(await refs(now)).toHaveLength(1);
  expect(await refs(now + 60000)).toEqual([]);
  await fixture.store.memories.purgeExpired(now + 60000);
  expect(await refs(now + 60000)).toEqual([]);
});

test("cleanup scope references stay isolated and refresh after memory writes and removals", async () => {
  const refs = () => fixture.store.memories.scopedRefs("org", ["agent"], now);
  expect(await refs()).toEqual([]);
  const scope = { kind: "routine" as const, id: crypto.randomUUID() };
  const id = await add(scope);
  await add(scope, "Another note in the same scope");
  await add({ kind: "profile" }, "Keep this rule");
  const expected = [{ userAgentId: "agent", ...scope }];
  expect(await refs()).toEqual(expected);
  expect(await fixture.store.memories.scopedRefs("other", ["agent"], now)).toEqual([]);
  expect(await fixture.store.memories.scopedRefs("org", ["other"], now)).toEqual([]);
  expect(await refs()).toEqual(expected);
  const entries = await list([scope]);
  await fixture.store.memories.apply(
    "org",
    "agent",
    entries.map((entry) => ({ op: "remove", id: entry.id })),
    owner,
    now + 1,
  );
  expect(await refs()).toEqual([]);
  expect(await list()).toMatchObject([{ text: "Keep this rule" }]);
  expect(
    (
      await fixture.store.memories.changedSince(
        "org",
        "agent",
        [`routine:${scope.id}`],
        now,
        now + 1,
      )
    ).removedIds,
  ).toContain(id);
});

test("decode sources only for returned memory rows, never for quota checks", async () => {
  const scope = { kind: "profile" } as const;
  await fixture.store.memories.apply(
    "org",
    "agent",
    Array.from({ length: 100 }, () => ({ op: "add" as const, scope, text: "existing" })),
    origin,
    now,
  );
  const expiring = await add(scope, "temporary", new Date(now + 2).toISOString());
  const decoded = spyOn(memories.sources, "mapFromDriverValue");
  try {
    const { createdIds } = await fixture.store.memories.apply(
      "org",
      "agent",
      [{ op: "add", scope, text: "new" }],
      origin,
      now + 1,
    );
    const quota = decoded.mock.calls.length;
    decoded.mockClear();
    const delta = await fixture.store.memories.changedSince(
      "org",
      "agent",
      ["profile"],
      now,
      now + 2,
    );
    expect(delta.entries.map((entry) => entry.id)).toEqual(createdIds);
    expect(delta.removedIds).toEqual([expiring]);
    const changes = decoded.mock.calls.length;
    decoded.mockClear();
    expect(await list([scope], now + 2)).toHaveLength(101);
    expect({ quota, changes, listed: decoded.mock.calls.length }).toEqual({
      quota: 0,
      changes: 2,
      listed: 101,
    });
  } finally {
    decoded.mockRestore();
  }
});

test("all scopes keep their structured source and isolate organizations and agents", async () => {
  const scope: MemoryScope = { kind: "subscription", id: crypto.randomUUID() };
  const id = await add(scope);
  expect(await list([scope])).toEqual([
    {
      id,
      scope,
      text: "Keep this",
      expiresAt: null,
      originTurnId: "turn",
      originConversationId: "conversation",
      originThreadId: "thread",
      originPrivate: false,
      sources: [{ memoryId: null, ...origin, private: false }],
      createdAt: now,
      updatedAt: now,
    },
  ]);
  expect(await list([{ kind: "routine", id: scope.id }])).toEqual([]);
  expect(await fixture.store.memories.list("other", "agent", undefined, now)).toEqual([]);
  expect(await fixture.store.memories.list("org", "other", undefined, now)).toEqual([]);
  await rejects(
    fixture.store.memories.apply(
      "other",
      "agent",
      [{ op: "replace", id, text: "stolen" }],
      owner,
      now + 1,
    ),
    /not found/,
  );
  await fixture.store.memories.apply("org", "other", [{ op: "remove", id }], owner, now + 1);
  expect((await list())[0]!.text).toBe("Keep this");
});

test("profile and scoped memory total caps are enforced atomically", async () => {
  for (const scope of [
    { kind: "profile" },
    { kind: "subscription", id: crypto.randomUUID() },
    { kind: "routine", id: crypto.randomUUID() },
  ] satisfies MemoryScope[]) {
    const length = scope.kind === "profile" ? 500 : 2000;
    const operations = Array.from({ length: 4000 / length }, () => ({
      op: "add" as const,
      scope,
      text: "x".repeat(length),
    }));
    await fixture.store.memories.apply("org", "agent", operations, origin, now);
    await rejects(
      fixture.store.memories.apply(
        "org",
        "agent",
        [{ op: "add", scope, text: "private overflow" }],
        origin,
        now,
      ),
      new RegExp(`16 more ${scope.kind} characters`),
    );
    expect((await list([scope])).reduce((total, row) => total + row.text.length, 0)).toBe(4000);
  }
});

test.each([
  [{ kind: "profile" }, 500],
  [{ kind: "notes" }, 500],
  [{ kind: "routine", id: crypto.randomUUID() }, 2000],
  [{ kind: "subscription", id: crypto.randomUUID() }, 2000],
] satisfies [MemoryScope, number][])(
  "%j accepts its entry limit and leaves memory unchanged after oversized writes",
  async (scope, limit) => {
    const id = await add(scope, "x".repeat(limit));
    const other = await add(scope, "Keep this too.");
    const before = await list();
    for (const operation of [
      { op: "add" as const, scope, text: "x".repeat(limit + 1) },
      { op: "add" as const, scope, text: "x".repeat(limit + 1), replaces: id },
      { op: "replace" as const, id, text: "x".repeat(limit + 1) },
    ]) {
      await rejects(
        fixture.store.memories.apply(
          "org",
          "agent",
          [{ op: "remove", id: other }, operation],
          origin,
          now + 1,
        ),
      );
      expect(await list(undefined, now + 1)).toEqual(before);
    }
  },
);

test.each(["profile", "notes"] as const)(
  "%s oversized-entry errors explain shortening, not freeing capacity",
  async (kind) => {
    await rejects(
      add({ kind }, "x".repeat(501)),
      new RegExp(`${kind}.*500 characters.*Shorten this entry`),
    );
  },
);

test("notes count cap and final transaction state allow a merge at capacity", async () => {
  const notes = { kind: "notes" } as const;
  await fixture.store.memories.apply(
    "org",
    "agent",
    Array.from({ length: 50 }, (_, index) => ({
      op: "add",
      scope: notes,
      text: `note ${index}`,
    })),
    origin,
    now,
  );
  await rejects(add(notes), /1 more note slot/);
  const previous = (await list([notes]))[0]!;
  const result = await fixture.store.memories.apply(
    "org",
    "agent",
    [
      { op: "add", scope: notes, text: "merged" },
      { op: "remove", id: previous.id },
    ],
    origin,
    now + 1,
  );
  expect(result.applied).toBe(2);
  expect(await list([notes], now + 1)).toHaveLength(50);
});

test("notes default to 14 days, bound explicit expiry, and expired entries hide without a purge", async () => {
  const id = await add({ kind: "notes" });
  expect((await list())[0]!.expiresAt).toBe(
    new Date(now + memoryLimits.notesDefaultExpiryMs).toISOString(),
  );
  await rejects(
    add(
      { kind: "notes" },
      "too late",
      new Date(now + memoryLimits.notesMaxExpiryMs + 1).toISOString(),
    ),
    /90 days/,
  );
  await rejects(add({ kind: "profile" }, "past", new Date(now).toISOString()), /future/);
  const expiry = now + memoryLimits.notesDefaultExpiryMs;
  await add({ kind: "profile" }, "temporary preference", new Date(expiry).toISOString());
  expect(await list(undefined, expiry)).toEqual([]);
  expect(await fixture.store.memories.changedSince("org", "agent", ["notes"], now, expiry)).toEqual(
    {
      entries: [],
      removedIds: [id],
    },
  );
  await fixture.store.memories.purgeExpired(expiry);
  expect(await fixture.store.memories.changedSince("org", "agent", ["notes"], now, expiry)).toEqual(
    {
      entries: [],
      removedIds: [id],
    },
  );
  await fixture.store.memories.purgeExpired(expiry + memoryLimits.tombstoneRetentionMs + 1);
  expect(
    await fixture.store.memories.changedSince(
      "org",
      "agent",
      ["notes"],
      now,
      expiry + memoryLimits.tombstoneRetentionMs + 1,
    ),
  ).toEqual({
    entries: [],
    removedIds: [],
  });
});

test("a purge runs no statement until an entry expires or a tombstone's retention ends", async () => {
  const { store, measure } = fixture;
  const expiry = now + 60_000;
  const id = await add({ kind: "notes" }, "short", new Date(expiry).toISOString());
  const purge = async (at: number) =>
    (await measure(() => store.memories.purgeExpired(at))).statements;
  expect((await purge(now)).length).toBeGreaterThan(0);
  expect(await purge(now + 30_000)).toEqual([]);
  expect(await purge(expiry - 1)).toEqual([]);
  expect((await purge(expiry)).length).toBeGreaterThan(0);
  expect(await store.memories.changedSince("org", "agent", ["notes"], now, expiry)).toEqual({
    entries: [],
    removedIds: [id],
  });
  const retained = expiry + memoryLimits.tombstoneRetentionMs;
  expect(await purge(retained)).toEqual([]);
  expect((await purge(retained + 1)).length).toBeGreaterThan(0);
  expect(await store.memories.changedSince("org", "agent", ["notes"], now, retained + 1)).toEqual({
    entries: [],
    removedIds: [],
  });
  const sooner = retained + 2 + 1_000;
  await fixture.store.memories.apply(
    "org",
    "agent",
    [
      {
        op: "add",
        scope: { kind: "notes" },
        text: "soon",
        expiresAt: new Date(sooner).toISOString(),
      },
    ],
    origin,
    retained + 2,
  );
  expect((await purge(retained + 3)).length).toBeGreaterThan(0);
  expect(await purge(sooner - 1)).toEqual([]);
  expect((await purge(sooner)).length).toBeGreaterThan(0);
  expect(await list(undefined, sooner)).toEqual([]);
});

test("an apply overlapping purge completion invalidates its stale next-expiry deadline", async () => {
  const statements: string[] = [];
  const connection = await openLocalDatabase(fixture.path, undefined, (query) =>
    statements.push(query),
  );
  const serial = serialTransactions(connection.database);
  const committed = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let holdNextCommit = false;
  const run: RunTransaction = async (operation) => {
    const hold = holdNextCommit;
    holdNextCommit = false;
    const result = await serial(operation);
    if (hold) {
      committed.resolve();
      await release.promise;
    }
    return result;
  };
  const repository = memoryRepository(run);
  let purging: Promise<void> | undefined;
  try {
    await repository.apply(
      "org",
      "agent",
      [
        {
          op: "add",
          scope: { kind: "notes" },
          text: "Later expiry",
          expiresAt: new Date(now + 60_000).toISOString(),
        },
      ],
      origin,
      now,
    );
    holdNextCommit = true;
    purging = repository.purgeExpired(now);
    await committed.promise;
    const earlier = now + 1_000;
    const { createdIds } = await repository.apply(
      "org",
      "agent",
      [
        {
          op: "add",
          scope: { kind: "notes" },
          text: "Earlier expiry",
          expiresAt: new Date(earlier).toISOString(),
        },
      ],
      origin,
      now + 1,
    );
    release.resolve();
    await purging;
    statements.length = 0;
    await repository.purgeExpired(earlier);
    expect(statements.length).toBeGreaterThan(0);
    const row = await run((tx) =>
      tx
        .select()
        .from(memories)
        .where(
          and(
            eq(memories.organizationId, "org"),
            eq(memories.userAgentId, "agent"),
            eq(memories.id, createdIds[0]!),
          ),
        )
        .get(),
    );
    expect(row).toMatchObject({ text: "", removedAt: earlier, updatedAt: earlier });
    statements.length = 0;
    await repository.purgeExpired(earlier + 1);
    expect(statements).toEqual([]);
  } finally {
    release.resolve();
    await purging;
    connection.close();
  }
});

test("replace keeps the ID and expiry; remember replaces creates an ID and a tombstone", async () => {
  const scope = { kind: "notes" } as const;
  const expiresAt = new Date(now + 1000).toISOString();
  const id = await add(scope, "old", expiresAt);
  await fixture.store.memories.apply(
    "org",
    "agent",
    [{ op: "replace", id, text: "edited" }],
    owner,
    now + 1,
  );
  expect((await list(undefined, now + 1))[0]).toMatchObject({
    id,
    text: "edited",
    expiresAt,
    originTurnId: null,
    createdAt: now,
    updatedAt: now + 1,
  });
  await rejects(
    fixture.store.memories.apply(
      "org",
      "agent",
      [{ op: "add", scope: { kind: "profile" }, text: "wrong scope", replaces: id }],
      origin,
      now + 2,
    ),
    /not found in this scope/,
  );
  const { createdIds } = await fixture.store.memories.apply(
    "org",
    "agent",
    [{ op: "add", scope, text: "replacement", replaces: id }],
    origin,
    now + 2,
  );
  expect(
    await fixture.store.memories.changedSince("org", "agent", ["notes"], now + 1, now + 2),
  ).toMatchObject({
    entries: [{ id: createdIds[0], text: "replacement" }],
    removedIds: [id],
  });
  expect(
    await fixture.store.memories.changedSince("org", "agent", ["notes"], now + 2, now + 2),
  ).toEqual({
    entries: [],
    removedIds: [],
  });
});

test("a failed batch rolls back earlier writes and forget is idempotent", async () => {
  const id = await add({ kind: "notes" });
  await rejects(
    fixture.store.memories.apply(
      "org",
      "agent",
      [
        { op: "remove", id },
        { op: "replace", id: crypto.randomUUID(), text: "missing" },
      ],
      origin,
      now + 1,
    ),
    /not found/,
  );
  expect((await list())[0]!.id).toBe(id);
  await fixture.store.memories.apply("org", "agent", [{ op: "remove", id }], owner, now + 2);
  await fixture.store.memories.apply("org", "agent", [{ op: "remove", id }], owner, now + 3);
  expect(await list(undefined, now + 3)).toEqual([]);
  expect(
    await fixture.store.memories.changedSince("org", "agent", ["notes"], now + 2, now + 3),
  ).toEqual({
    entries: [],
    removedIds: [],
  });
});

test("replacement can renew a note's expiry without changing its identity or privacy", async () => {
  const id = await add({ kind: "notes" }, "Owner asked about Acme on November 30.");
  const later = now + 10 * 24 * 60 * 60_000;
  const expiresAt = new Date(later + memoryLimits.notesDefaultExpiryMs).toISOString();
  await fixture.store.memories.apply(
    "org",
    "agent",
    [
      {
        op: "replace",
        id,
        text: "Owner asked about Acme on November 30 and December 10.",
        expiresAt,
      },
    ],
    { ...origin, private: true },
    later,
  );
  expect(await list(undefined, now + memoryLimits.notesDefaultExpiryMs)).toMatchObject([
    { id, expiresAt, originPrivate: true, createdAt: now, updatedAt: later },
  ]);
  expect(await list(undefined, Date.parse(expiresAt))).toEqual([]);
});

test.each(["past", "too-far"] as const)(
  "replacement rejects %s expiry and rolls back the batch",
  async (invalid) => {
    const id = await add({ kind: "notes" }, "Original note");
    const before = await list();
    const expiresAt = new Date(
      invalid === "past" ? now : now + memoryLimits.notesMaxExpiryMs + 2,
    ).toISOString();
    await rejects(
      fixture.store.memories.apply(
        "org",
        "agent",
        [
          { op: "add", scope: { kind: "notes" }, text: "Must roll back" },
          { op: "replace", id, text: "Invalid renewal", expiresAt },
        ],
        origin,
        now + 1,
      ),
      invalid === "past" ? /future/ : /90 days/,
    );
    expect(await list(undefined, now + 1)).toEqual(before);
  },
);

test.each(["replace", "remove"] as const)(
  "a review cannot %s memory after a same-timestamp owner edit",
  async (op) => {
    const id = await add({ kind: "profile" }, "Original rule");
    const snapshot = await list();
    await fixture.store.memories.apply(
      "org",
      "agent",
      [{ op: "replace", id, text: "Owner correction" }],
      owner,
      now,
    );
    const before = await list();
    await rejects(
      fixture.store.memories.apply(
        "org",
        "agent",
        [
          { op: "add", scope: { kind: "notes" }, text: "Must not be added" },
          ...(op === "replace"
            ? [{ op: "replace" as const, id, text: "Stale rule" }]
            : [{ op: "remove" as const, id }]),
        ],
        origin,
        now + 1,
        snapshot,
      ),
      /changed since this review/,
    );
    expect(await list(undefined, now + 1)).toEqual(before);
  },
);

test("a review cannot recreate a source entry removed after its snapshot", async () => {
  const id = await add({ kind: "profile" }, "Withdrawn rule");
  const snapshot = await list();
  await fixture.store.memories.apply("org", "agent", [{ op: "remove", id }], owner, now + 1);
  await rejects(
    fixture.store.memories.apply(
      "org",
      "agent",
      [{ op: "add", scope: { kind: "profile" }, text: "Withdrawn rule" }],
      origin,
      now + 2,
      snapshot,
    ),
    /changed since this review/,
  );
  expect(await list(undefined, now + 2)).toEqual([]);
});

test("a current review snapshot allows writes and ignores other organizations and agents", async () => {
  const id = await add({ kind: "profile" }, "Original rule");
  const snapshot = await list();
  for (const [org, agent] of [
    ["other", "agent"],
    ["org", "other"],
  ] as const) {
    await fixture.store.memories.apply(
      org,
      agent,
      [{ op: "add", scope: { kind: "profile" }, text: "Unrelated rule" }],
      owner,
      now + 1,
    );
  }
  await fixture.store.memories.apply(
    "org",
    "agent",
    [{ op: "replace", id, text: "Reviewed rule" }],
    origin,
    now + 2,
    snapshot,
  );
  expect(await list(undefined, now + 2)).toMatchObject([{ id, text: "Reviewed rule" }]);
});

test("an empty review snapshot detects a new rule before accepting stale additions", async () => {
  const snapshot = await list();
  const id = await add({ kind: "profile" }, "New owner rule");
  await rejects(
    fixture.store.memories.apply(
      "org",
      "agent",
      [{ op: "add", scope: { kind: "profile" }, text: "Outdated rule" }],
      origin,
      now + 1,
      snapshot,
    ),
    /changed since this review/,
  );
  expect(await list(undefined, now + 1)).toMatchObject([{ id, text: "New owner rule" }]);
});

test("reflection completion stores only the covered position, scoped to organization and agent", async () => {
  const { memoryReflections } = fixture.store;
  expect(await memoryReflections.get("org", "agent")).toBeUndefined();
  await memoryReflections.completed("org", "agent", "10", now);
  await memoryReflections.completed("org", "agent", "20", now + 1);
  await memoryReflections.completed("org", "agent", "9", now + 2);
  expect((await memoryReflections.get("org", "agent"))?.through).toBe("20");
  const reopened = await AgentWorkStore.open(fixture.path);
  try {
    expect(await reopened.memoryReflections.get("org", "agent")).toEqual({
      organizationId: "org",
      userAgentId: "agent",
      through: "20",
      reflectedAt: now + 1,
    });
  } finally {
    reopened.close();
  }
  expect(await memoryReflections.get("other", "agent")).toBeUndefined();
  expect(await memoryReflections.get("org", "other")).toBeUndefined();
});

test("a reflection position is read once, then follows completions without a statement", async () => {
  const { store, measure } = fixture;
  const first = await measure(() => store.memoryReflections.get("org", "agent"));
  expect(first.result).toBeUndefined();
  expect(first.statements.length).toBeGreaterThan(0);
  expect(await measure(() => store.memoryReflections.get("org", "agent"))).toEqual({
    result: undefined,
    statements: [],
  });
  await store.memoryReflections.completed("org", "agent", "30", now);
  const after = await measure(() => store.memoryReflections.get("org", "agent"));
  expect(after.statements).toEqual([]);
  expect(after.result).toMatchObject({ through: "30", reflectedAt: now });
  const reopened = await AgentWorkStore.open(fixture.path);
  try {
    expect(await reopened.memoryReflections.get("org", "agent")).toEqual(after.result);
  } finally {
    reopened.close();
  }
});

test("private origins and keeper adds stay private through replacements and owner edits", async () => {
  const { store } = fixture;
  const result = await store.memories.apply(
    "org",
    "agent",
    [
      { op: "add", scope: { kind: "profile" }, text: "Learned in a direct conversation." },
      { op: "add", scope: { kind: "notes" }, text: "A keeper merge.", private: true },
    ],
    { ...origin, private: true },
    now,
  );
  const profileId = result.createdIds[0]!;
  const notesId = result.createdIds[1]!;
  await store.memories.apply(
    "org",
    "agent",
    [{ op: "replace", id: profileId, text: "Owner edit." }],
    owner,
    now + 1,
  );
  expect((await list(undefined, now + 1)).map((entry) => entry.originPrivate)).toEqual([
    true,
    true,
  ]);
  const replacement = await store.memories.apply(
    "org",
    "agent",
    [
      { op: "add", scope: { kind: "profile" }, text: "Still private.", replaces: profileId },
      { op: "add", scope: { kind: "notes" }, text: "Copied by keeper.", private: true },
      { op: "replace", id: notesId, text: "Keeper replacement." },
    ],
    owner,
    now + 2,
  );
  const entries = await list(undefined, now + 2);
  expect(entries.map((entry) => entry.id).sort()).toEqual(
    [notesId, ...replacement.createdIds].sort(),
  );
  expect(entries.map((entry) => entry.originPrivate)).toEqual([true, true, true]);
});

test("merged sources survive replacement, source removal, and owner edits without losing privacy", async () => {
  const id = await add({ kind: "notes" }, "Public note.");
  const privateSource = {
    memoryId: crypto.randomUUID(),
    turnId: "private-turn",
    conversationId: "private-conversation",
    threadId: null,
    private: true,
  };
  await fixture.store.memories.apply(
    "org",
    "agent",
    [{ op: "replace", id, text: "Merged note.", provenance: [privateSource] }],
    { turnId: "review", conversationId: null, threadId: null },
    now + 1,
  );
  const entry = (await list(undefined, now + 1))[0]!;
  expect(entry.originPrivate).toBe(true);
  expect(entry.sources).toEqual([{ memoryId: null, ...origin, private: false }, privateSource]);
  const { createdIds } = await fixture.store.memories.apply(
    "org",
    "agent",
    [{ op: "add", scope: { kind: "notes" }, text: "Replacement.", replaces: id }],
    owner,
    now + 2,
  );
  await fixture.store.memories.apply(
    "org",
    "agent",
    [{ op: "replace", id: createdIds[0]!, text: "Owner correction." }],
    owner,
    now + 3,
  );
  expect((await list(undefined, now + 3))[0]).toMatchObject({
    originPrivate: true,
    sources: entry.sources,
  });
});

test("review privacy applies to replacements even when their declared sources are public", async () => {
  const id = await add({ kind: "profile" }, "Public preference.");
  const publicSource = { memoryId: null, ...origin, private: false };
  await fixture.store.memories.apply(
    "org",
    "agent",
    [{ op: "replace", id, text: "Learned from mixed context.", provenance: [publicSource] }],
    { ...owner, private: true },
    now + 1,
  );
  expect(await list(undefined, now + 1)).toMatchObject([
    { id, originPrivate: true, sources: [publicSource] },
  ]);
});
