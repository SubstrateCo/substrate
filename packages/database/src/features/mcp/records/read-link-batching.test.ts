import { entityGrants } from "../../../core/permissions/schema";
import { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, ValidationError } from "../../../errors";
import { mcpFixture } from "../../../testing/agent-work/mcp";
import { dmTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries } from "../../../testing/queries";
import { recordFixtures } from "../../../testing/records";
import { rejection } from "../../../testing/rejection";
import { accessRequests } from "../../access-requests/schema";
import { mcpRecordTools } from "./records";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();
const identity = () => ({ userId: "alice", organizationId: f.orgA });
const ownerContext = () =>
  new RepositoryContext(f.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
    userId: "alice",
  });

test("header batches keep input order with one access query and no domain or attachment reads", async () => {
  const first = await recordFixtures.task(ownerContext());
  const second = await recordFixtures.file_folder(ownerContext());
  const tracked = recordQueries();
  const ctx = new RepositoryContext(tracked.db, ownerContext().scope);
  const result = await mcpRecordTools(ctx, identity()).get({
    recordIds: [second.entityId, first.entityId],
    projection: "header",
  });
  expect(result.records.map((record) => [record.recordId, record.title])).toEqual([
    [second.entityId, second.title],
    [first.entityId, first.title],
  ]);
  expect(
    result.records.every((record) => !("detail" in record) && !("attachments" in record)),
  ).toBe(true);
  expect(tracked.queries).toHaveLength(1);
});

test("full read batches retain domain detail and deny any inaccessible member", async () => {
  const x = await mcpFixture(f);
  const turn = dmTurn(x.dm.id);
  const first = await recordFixtures.file_folder(ownerContext());
  const second = await recordFixtures.task(ownerContext());
  const result = await x.call(
    "get_records",
    { recordIds: [second.entityId, first.entityId] },
    turn,
  );
  expect(result.records).toMatchObject([
    { recordId: second.entityId, type: "task", detail: { title: second.title } },
    { recordId: first.entityId, type: "file_folder", detail: { name: first.title } },
  ]);
  const hidden = await f.forActor(f.bob).projects.create({ name: "Hidden" });
  expect(
    await rejection(
      x.call(
        "get_records",
        {
          recordIds: [first.entityId, hidden.entityId],
          projection: "header",
        },
        turn,
      ),
    ),
  ).toBeInstanceOf(AccessDeniedError);
});

test("mixed link updates roll back earlier adds and removals after a later domain error", async () => {
  const x = await mcpFixture(f);
  const turn = dmTurn(x.dm.id);
  const first = await recordFixtures.project(ownerContext());
  const second = await recordFixtures.project(ownerContext());
  const third = await recordFixtures.project(ownerContext());
  const pair = { recordId: first.entityId, otherRecordId: second.entityId };
  const invalid = {
    recordId: first.entityId,
    otherRecordId: third.entityId,
    relation: "blocks",
  };
  const links = async () =>
    (await x.call("list_related", { recordId: first.entityId, group: "links" }, turn)).links?.items;
  expect(
    await rejection(
      x.call(
        "update_record_links",
        {
          requestId: crypto.randomUUID(),
          updates: [
            { ...pair, linked: true },
            { ...invalid, linked: false },
          ],
        },
        turn,
      ),
    ),
  ).toBeInstanceOf(ValidationError);
  expect(await links()).toEqual([]);
  expect(
    await x.call(
      "update_record_links",
      {
        requestId: crypto.randomUUID(),
        updates: [{ ...pair, linked: true }],
      },
      turn,
    ),
  ).toEqual({
    records: [{ ...pair, relation: "related_to", linked: true }],
  });
  expect(
    await rejection(
      x.call(
        "update_record_links",
        {
          requestId: crypto.randomUUID(),
          updates: [
            { ...pair, linked: false },
            { ...invalid, linked: true },
          ],
        },
        turn,
      ),
    ),
  ).toBeInstanceOf(ValidationError);
  expect(await links()).toMatchObject([{ entityId: second.entityId }]);
});

test("link batches replay once, recheck every end, and unlink in input order", async () => {
  const x = await mcpFixture(f);
  const turn = dmTurn(x.dm.id);
  const first = await recordFixtures.project(ownerContext());
  const second = await recordFixtures.project(ownerContext());
  const foreign = f.forActor(f.bob);
  const target = await foreign.projects.create({ name: "Shared" });
  await foreign.permissions.grant({
    entityId: target.entityId,
    actorEntityId: f.alice,
    level: "view",
  });
  const input = {
    requestId: crypto.randomUUID(),
    updates: [
      { recordId: first.entityId, otherRecordId: target.entityId, linked: true },
      { recordId: second.entityId, otherRecordId: target.entityId, linked: true },
    ],
  };
  const linked = await x.call("update_record_links", input, turn);
  expect(linked).toEqual({
    records: input.updates.map((link) => ({ ...link, relation: "related_to" })),
  });
  expect(await x.call("update_record_links", input, turn)).toEqual(linked);
  const unlinked = await x.call(
    "update_record_links",
    {
      requestId: crypto.randomUUID(),
      updates: input.updates.map((item) => ({ ...item, linked: false })),
    },
    turn,
  );
  expect(unlinked).toEqual({
    records: input.updates.map((link) => ({ ...link, relation: "related_to", linked: false })),
  });
  await f.db
    .delete(entityGrants)
    .where(
      and(eq(entityGrants.entityId, target.entityId), eq(entityGrants.actorEntityId, f.alice)),
    );
  expect(await rejection(x.call("update_record_links", input, turn))).toBeInstanceOf(
    AccessDeniedError,
  );
});

test("mixed task and message updates preserve direction, input order and task status", async () => {
  const x = await mcpFixture(f);
  const turn = dmTurn(x.dm.id);
  const first = await recordFixtures.task(ownerContext());
  const second = await recordFixtures.task(ownerContext());
  const message = await x.alice.sendMessage(x.dm.id, "Launch context");
  await x.call(
    "update_record_links",
    {
      requestId: crypto.randomUUID(),
      updates: [
        {
          recordId: first.entityId,
          otherRecordId: second.entityId,
          relation: "blocks",
          linked: true,
        },
      ],
    },
    turn,
  );
  const updates: WorkspaceApiRequest["input"][] = [
    { recordId: first.entityId, otherRecordId: second.entityId, relation: "blocks", linked: false },
    {
      recordId: first.entityId,
      otherRecordId: second.entityId,
      relation: "blocked_by",
      linked: true,
    },
    { recordId: first.entityId, messageId: message.id, linked: true },
  ];
  const result = await x.call(
    "update_record_links",
    {
      requestId: crypto.randomUUID(),
      updates,
    },
    turn,
  );
  expect(result.records).toEqual([
    { recordId: first.entityId, otherRecordId: second.entityId, relation: "blocks", linked: false },
    {
      recordId: first.entityId,
      otherRecordId: second.entityId,
      relation: "blocked_by",
      linked: true,
    },
    { recordId: first.entityId, messageId: message.id, relation: "related_to", linked: true },
  ]);
  const context = await x.call("list_related", { recordId: first.entityId }, turn);
  expect(context.links?.items).toMatchObject([
    { entityId: second.entityId, relation: "blocks", direction: "incoming" },
  ]);
  expect(context.messages?.items).toMatchObject([{ messageId: message.id }]);
  const record = await x.call("get_records", { recordId: first.entityId }, turn);
  if (record.type !== "task") throw new Error("Expected a task");
  expect(record.detail.status).toBe("not_started");
  await x.call(
    "update_record_links",
    {
      requestId: crypto.randomUUID(),
      updates: updates.map((item) => ({ ...item, linked: false })),
    },
    turn,
  );
  const removed = await x.call("list_related", { recordId: first.entityId }, turn);
  expect(removed.links?.items).toEqual([]);
  expect(removed.messages?.items).toEqual([]);
});

test("access request batches are atomic, preserve owner identity and check every replayed request", async () => {
  const x = await mcpFixture(f);
  const turn = dmTurn(x.dm.id);
  const bob = await f.forSession("bob");
  const { result: first } = await bob.projects.create({ name: "First private" });
  const { result: second } = await bob.projects.create({ name: "Second private" });
  const requests = [first, second].map((record) => ({
    recordId: record.entityId,
    reason: "Review the launch.",
  }));
  expect(
    await rejection(
      x.call(
        "request_record_access",
        {
          requestId: crypto.randomUUID(),
          records: [requests[0]!, { recordId: crypto.randomUUID(), reason: "Missing" }],
        },
        turn,
      ),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await f.db.select().from(accessRequests)).toEqual([]);
  expect(await bob.feed.list()).toEqual([]);
  const input = { requestId: crypto.randomUUID(), records: requests };
  const result = await x.call("request_record_access", input, turn);
  expect(result.records).toEqual(
    requests.map((request) => ({
      recordId: request.recordId,
      accessRequestId: expect.any(String),
      status: "pending",
    })),
  );
  expect(await x.call("request_record_access", input, turn)).toEqual(result);
  expect(await bob.feed.list()).toHaveLength(2);
  expect(
    (await f.db.select().from(accessRequests)).map((request) => request.requesterActorEntityId),
  ).toEqual([f.alice, f.alice]);
  await f.db
    .delete(accessRequests)
    .where(eq(accessRequests.id, result.records[1]!.accessRequestId!));
  expect(await rejection(x.call("request_record_access", input, turn))).toBeInstanceOf(
    AccessDeniedError,
  );
});

test("already-granted access request batches recheck every record on replay", async () => {
  const x = await mcpFixture(f);
  const turn = dmTurn(x.dm.id);
  const bob = await f.forSession("bob");
  const { result: first } = await bob.projects.create({ name: "First shared" });
  const { result: second } = await bob.projects.create({ name: "Second shared" });
  for (const project of [first, second])
    await f.forActor(f.bob).permissions.grant({
      entityId: project.entityId,
      actorEntityId: f.alice,
      level: "view",
    });
  const input = {
    requestId: crypto.randomUUID(),
    records: [first, second].map((record) => ({ recordId: record.entityId, reason: "Review" })),
  };
  expect(await x.call("request_record_access", input, turn)).toEqual({
    records: [first, second].map((record) => ({
      recordId: record.entityId,
      accessRequestId: null,
      status: "already_granted",
    })),
  });
  await bob.projects.revoke(second.entityId, f.alice);
  expect(await rejection(x.call("request_record_access", input, turn))).toBeInstanceOf(
    AccessDeniedError,
  );
});
import type { WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";
