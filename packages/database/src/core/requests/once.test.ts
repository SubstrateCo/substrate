import { ConflictError } from "../../errors";
import { idempotentRequests } from "../../schema";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { RepositoryContext } from "../repository-context";
import {
  claimReceipts,
  claimRequest,
  previousRequest,
  recordRequest,
  requestFingerprint,
  saveRequestResult,
} from "./once";
import { describe, expect, test } from "bun:test";

test("the fingerprint is the same for equal input in any key order", () => {
  expect(requestFingerprint({ a: 1, b: [1, { c: "x", d: null }] })).toBe(
    requestFingerprint({ b: [1, { d: null, c: "x" }], a: 1 }),
  );
  expect(requestFingerprint({ a: 1, skipped: undefined })).toBe(requestFingerprint({ a: 1 }));
  expect(requestFingerprint({ a: 1 })).not.toBe(requestFingerprint({ a: 2 }));
});

describe("persisted requests", () => {
  const f = setupDatabase();

  test("receipt batches keep first occurrences and roll back fresh claims on a conflicting retry", async () => {
    const receipt = {
      organizationId: f.orgA,
      actorEntityId: f.alice,
      operation: "admit_subscription_activity",
      requestId: crypto.randomUUID(),
      fingerprint: "first",
    };
    const other = { ...receipt, actorEntityId: f.bob };
    const fresh = { ...receipt, requestId: crypto.randomUUID() };
    const claim = (rows: (typeof receipt)[]) => f.db.transaction((tx) => claimReceipts(tx, rows));
    expect(await claim([receipt, receipt, other])).toEqual(new Set([0, 2]));
    expect(await rejection(claim([fresh, { ...receipt, fingerprint: "changed" }]))).toBeInstanceOf(
      ConflictError,
    );
    expect(await claim([other, fresh, receipt, fresh])).toEqual(new Set([1]));
  });

  test("a request is claimed once per actor, operation and request ID, and the claim rolls back", async () => {
    const key = {
      organizationId: f.orgA,
      actorEntityId: f.alice,
      operation: "get_record_discussion",
      requestId: crypto.randomUUID(),
    };
    const output = { conversationId: crypto.randomUUID() };
    const claim = (receipt: typeof key, fingerprint = "parsed input") =>
      claimRequest(f.db, receipt, fingerprint);
    expect(await claim(key)).toBeNull();
    await saveRequestResult(f.db, key, output);
    expect(await claim(key)).toMatchObject({
      ...key,
      fingerprint: "parsed input",
      result: output,
    });
    expect(await rejection(claim(key, "other input"))).toBeInstanceOf(ConflictError);
    for (const other of [
      { actorEntityId: f.bob },
      { operation: "reply" },
      { requestId: crypto.randomUUID() },
    ])
      expect(await claim({ ...key, ...other })).toBeNull();
    const aborted = { ...key, requestId: crypto.randomUUID() };
    const failure = new Error("Rollback");
    expect(
      await rejection(
        f.db.transaction(async (tx) => {
          await claimRequest(tx, aborted, "parsed input");
          await saveRequestResult(tx, aborted, output);
          throw failure;
        }),
      ),
    ).toBe(failure);
    expect(await claim(aborted)).toBeNull();
  });

  test("a domain write inside an agent tool call records on the tool's row, not a second one", async () => {
    const project = await f.forActor(f.alice).projects.create({ name: "Launch" });
    const requestId = crypto.randomUUID();
    const tool = {
      organizationId: f.orgA,
      actorEntityId: f.alice,
      operation: "create_folders",
      requestId,
    };
    expect(await claimRequest(f.db, tool, "tool input")).toBeNull();
    const plain = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
    const ctx = plain.forTurn(crypto.randomUUID(), { tool: "create_folders", requestId });
    expect(await previousRequest(ctx, "create_folder", requestId, "domain input")).toBeNull();
    await recordRequest(ctx, "create_folder", requestId, project.entityId);
    expect(await f.db.select().from(idempotentRequests)).toEqual([
      expect.objectContaining({
        operation: "create_folders",
        fingerprint: "tool input",
        entityId: project.entityId,
      }),
    ]);

    // Without a tool call the domain write claims its own row and returns its record on a retry.
    const own = crypto.randomUUID();
    expect(await previousRequest(plain, "company", own, "domain input")).toBeNull();
    await recordRequest(plain, "company", own, project.entityId);
    expect(await previousRequest(plain, "company", own, "domain input")).toBe(project.entityId);
    expect(await rejection(previousRequest(plain, "company", own, "other"))).toBeInstanceOf(
      ConflictError,
    );
  });
});
