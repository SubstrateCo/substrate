import { openTestStore } from "./test-support.ts";
import { unseenThreadMessage } from "./thread-cursor.ts";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { rejects } from "node:assert/strict";

let fixture: Awaited<ReturnType<typeof openTestStore>>;
beforeEach(async () => {
  fixture = await openTestStore();
});
afterEach(() => fixture.cleanup());

async function session(organizationId = "org-1") {
  const sessionId = crypto.randomUUID();
  await fixture.store.nativeSessions.ensure(
    organizationId,
    { sessionId, userAgentId: "agent-1", harness: "claude" },
    0,
  );
  return sessionId;
}

async function open(sessionId: string, policyVersion = 1, organizationId = "org-1") {
  await fixture.store.nativeSessions.setPrefix(
    organizationId,
    sessionId,
    { prefix: "prefix", policyVersion, workspace: null },
    1,
  );
  await fixture.store.nativeSessions.opened(
    organizationId,
    sessionId,
    { nativeSessionId: "native" },
    1,
  );
}

test("changing harness starts one fresh epoch without touching another organization", async () => {
  const id = await session();
  const { nativeSessions } = fixture.store;
  await open(id);
  await nativeSessions.advanceMemoryCursor("org-1", id, 100, 100);
  await nativeSessions.ensure(
    "org-2",
    { sessionId: id, userAgentId: "agent-1", harness: "claude" },
    0,
  );
  await open(id, 1, "org-2");
  const other = await nativeSessions.get("org-2", id);
  const input = { sessionId: id, userAgentId: "agent-1", harness: "opencode" as const };
  expect(await nativeSessions.ensure("org-1", input, 101)).toMatchObject({
    harness: "opencode",
    epoch: 1,
    nativeSessionId: null,
    prefix: null,
    memoryCursor: null,
  });
  expect((await nativeSessions.ensure("org-1", input, 102)).epoch).toBe(1);
  expect(await nativeSessions.get("org-2", id)).toEqual(other);
});

test("an epoch's first prefix fixes its working folder until the next epoch", async () => {
  const { store } = fixture;
  const id = await session();
  const prefix = (workspace: string | null, policyVersion = 1) =>
    store.nativeSessions.setPrefix("org-1", id, { prefix: "p", policyVersion, workspace }, 1);
  await prefix("C:\\project-a");
  await prefix("C:\\project-b", 2);
  expect(await store.nativeSessions.get("org-1", id)).toMatchObject({
    workspace: "C:\\project-a",
    policyVersion: 2,
  });
  await store.nativeSessions.rotate("org-1", id, 2);
  expect((await store.nativeSessions.get("org-1", id))?.workspace).toBeNull();
  await prefix("C:\\project-b");
  expect((await store.nativeSessions.get("org-1", id))?.workspace).toBe("C:\\project-b");
});

test("a session without a native session rotates at once; an open one hands off once", async () => {
  const { store } = fixture;
  const fresh = await session();
  expect(await store.nativeSessions.requestRotation("org-1", fresh, "usage", 1)).toEqual({
    action: "rotated",
  });
  expect((await store.nativeSessions.get("org-1", fresh))!.epoch).toBe(1);

  const opened = await session();
  await open(opened);
  expect(await store.nativeSessions.requestRotation("org-1", opened, "usage", 2)).toEqual({
    action: "submit",
    fromEpoch: 0,
  });
  expect(await store.nativeSessions.requestRotation("org-1", opened, "turns", 3)).toEqual({
    action: "pending",
  });
  await store.nativeSessions.rotate("org-1", opened, 4);
  expect(await store.nativeSessions.get("org-1", opened)).toMatchObject({
    epoch: 1,
    epochTurns: 0,
    nativeSessionId: null,
    prefix: null,
    rotation: null,
  });
});

test("a late submission failure cannot mark a new epoch for retry", async () => {
  const id = await session();
  const { nativeSessions } = fixture.store;
  await open(id);
  await nativeSessions.requestRotation("org-1", id, "policy", 2);
  await nativeSessions.applyReset("org-1", id, 1, 3);
  await nativeSessions.retryRotation("org-1", id, 0, 4);
  expect(await nativeSessions.get("org-1", id)).toMatchObject({ epoch: 1, rotation: null });
});

test("only a higher reset generation starts a new epoch, once", async () => {
  const { store } = fixture;
  const id = await session();
  await open(id);
  expect(await store.nativeSessions.applyReset("org-1", id, 0, 1)).toBe(false);
  expect(await store.nativeSessions.applyReset("org-1", id, 2, 1)).toBe(true);
  expect(await store.nativeSessions.get("org-1", id)).toMatchObject({
    epoch: 1,
    nativeSessionId: null,
    resetGeneration: 2,
  });
  expect(await store.nativeSessions.applyReset("org-1", id, 2, 2)).toBe(false);
  expect((await store.nativeSessions.get("org-1", id))!.epoch).toBe(1);
});

test("memory delivery advances once and rotation and reset clear its cursor", async () => {
  const id = await session();
  const { nativeSessions } = fixture.store;
  await nativeSessions.advanceMemoryCursor("org-1", id, 100, 100);
  await nativeSessions.advanceMemoryCursor("org-1", id, 99, 101);
  expect((await nativeSessions.get("org-1", id))!.memoryCursor).toBe(100);
  await nativeSessions.rotate("org-1", id, 102);
  expect((await nativeSessions.get("org-1", id))!.memoryCursor).toBeNull();
  await nativeSessions.advanceMemoryCursor("org-1", id, 200, 200);
  await nativeSessions.applyReset("org-1", id, 1, 201);
  expect((await nativeSessions.get("org-1", id))!.memoryCursor).toBeNull();
});

test("thread delivery upgrades timestamp cursors and ignores a late delivery after rotation", async () => {
  const sessionId = await session();
  const { nativeSessions } = fixture.store;
  const old = "2026-12-01T00:00:00.000Z";
  const createdAt = "2026-12-01T00:00:01.000Z";
  await nativeSessions.advanceThreadCursor("org-1", sessionId, old, 1);
  await nativeSessions.advanceThreadCursor("org-1", sessionId, ["steer"], 2, 0);
  const unseen = unseenThreadMessage((await nativeSessions.get("org-1", sessionId))!.threadCursor);
  expect(unseen({ id: "old", createdAt: old })).toBe(false);
  expect(unseen({ id: "steer", createdAt })).toBe(false);
  expect(unseen({ id: "other", createdAt })).toBe(true);
  await nativeSessions.rotate("org-1", sessionId, 3);
  await nativeSessions.advanceThreadCursor("org-1", sessionId, ["late"], 4, 0);
  expect((await nativeSessions.get("org-1", sessionId))!.threadCursor).toBeNull();
});

test("thread delivery advances by timestamp without rewriting older or equivalent positions", async () => {
  const id = await session();
  const { nativeSessions } = fixture.store;
  await nativeSessions.advanceThreadCursor("org-1", id, "2026-12-01T00:00:00.000Z", 1);
  const later = "2026-12-01T00:00:02.000Z";
  await nativeSessions.advanceThreadCursor("org-1", id, later, 2);
  expect(await nativeSessions.get("org-1", id)).toMatchObject({
    threadCursor: later,
    updatedAt: 2,
  });
  for (const [index, cursor] of [
    "2026-12-01T00:00:01.000Z",
    later,
    "2026-12-01T01:00:02.000+01:00",
    "2026-12-01T02:00:01.000+02:00",
  ].entries()) {
    await nativeSessions.advanceThreadCursor("org-1", id, cursor, 3 + index);
    expect(await nativeSessions.get("org-1", id)).toMatchObject({
      threadCursor: later,
      updatedAt: 2,
    });
  }
  const next = "2026-11-30T19:00:03.000-05:00";
  await nativeSessions.advanceThreadCursor("org-1", id, next, 10);
  expect(await nativeSessions.get("org-1", id)).toMatchObject({
    threadCursor: next,
    updatedAt: 10,
  });
});

for (const action of ["rotate", "reset"] as const) {
  test(`${action} clears only its session's thread cursor and starts delivery afresh`, async () => {
    const { nativeSessions } = fixture.store;
    const id = await session();
    const sibling = await session();
    await nativeSessions.ensure(
      "org-2",
      { sessionId: id, userAgentId: "agent-1", harness: "claude" },
      0,
    );
    const cursor = "2026-12-01T00:00:02.000Z";
    for (const [organizationId, sessionId] of [
      ["org-1", id],
      ["org-1", sibling],
      ["org-2", id],
    ] as const) {
      await nativeSessions.advanceThreadCursor(organizationId, sessionId, cursor, 1);
    }
    const siblingBefore = await nativeSessions.get("org-1", sibling);
    const otherBefore = await nativeSessions.get("org-2", id);
    if (action === "rotate") await nativeSessions.rotate("org-1", id, 2);
    else await nativeSessions.applyReset("org-1", id, 1, 2);
    expect(await nativeSessions.get("org-1", id)).toMatchObject({
      epoch: 1,
      threadCursor: null,
    });
    const earlier = "2026-12-01T00:00:01.000Z";
    await nativeSessions.advanceThreadCursor("org-1", id, earlier, 3);
    expect((await nativeSessions.get("org-1", id))!.threadCursor).toBe(earlier);
    expect(await nativeSessions.get("org-1", sibling)).toEqual(siblingBefore);
    expect(await nativeSessions.get("org-2", id)).toEqual(otherBefore);
  });
}

test("epoch bookkeeping fails for a session of another organization and returns the turn count", async () => {
  const id = await session();
  const { nativeSessions } = fixture.store;
  for (const write of [
    () => nativeSessions.countTurn("org-2", id, 1),
    () => nativeSessions.advanceMemoryCursor("org-2", id, 1, 1),
    () => nativeSessions.advanceThreadCursor("org-2", id, new Date(1).toISOString(), 1),
    () =>
      nativeSessions.setPrefix("org-2", id, { prefix: "p", policyVersion: 1, workspace: null }, 1),
  ])
    await rejects(write(), /Session not found/);
  await nativeSessions.advanceMemoryCursor("org-1", id, 5, 5);
  await nativeSessions.advanceMemoryCursor("org-1", id, 5, 6);
  expect(await nativeSessions.countTurn("org-1", id, 2)).toEqual({ epochTurns: 1, rotation: null });
  await open(id);
  await nativeSessions.requestRotation("org-1", id, "turns", 3);
  expect(await nativeSessions.countTurn("org-1", id, 4)).toEqual({
    epochTurns: 2,
    rotation: "turns",
  });
  expect(await nativeSessions.get("org-1", id)).toMatchObject({ epochTurns: 2, memoryCursor: 5 });
});

test("policy acknowledgments advance without rewriting the prefix or older and equal versions", async () => {
  const id = await session();
  const { nativeSessions } = fixture.store;
  await nativeSessions.readPolicyChanges("org-1", id, 3, 1);
  expect(await nativeSessions.get("org-1", id)).toMatchObject({
    policyVersion: null,
    updatedAt: 0,
  });
  await open(id);
  await nativeSessions.readPolicyChanges("org-1", id, 3, 2);
  expect(await nativeSessions.get("org-1", id)).toMatchObject({
    policyVersion: 3,
    prefix: "prefix",
    updatedAt: 2,
  });
  for (const [index, version] of [2, 3].entries()) {
    await nativeSessions.readPolicyChanges("org-1", id, version, 3 + index);
    expect(await nativeSessions.get("org-1", id)).toMatchObject({
      policyVersion: 3,
      prefix: "prefix",
      updatedAt: 2,
    });
  }
});

test("outdated policy lists open sessions of one organization that do not rotate yet", async () => {
  const { store } = fixture;
  const current = await session();
  const outdated = await session();
  const rotating = await session();
  const other = await session("org-2");
  await session();
  await open(current, 2);
  await open(outdated);
  await open(rotating);
  await open(other, 1, "org-2");
  await store.nativeSessions.requestRotation("org-1", rotating, "policy", 2);
  expect(await store.nativeSessions.outdatedPolicy("org-1", 2)).toEqual([
    { sessionId: outdated, userAgentId: "agent-1", updatedAt: 1 },
  ]);
  expect(await store.nativeSessions.get("org-2", current)).toBeUndefined();
});
