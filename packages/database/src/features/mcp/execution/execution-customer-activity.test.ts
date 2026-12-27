import { mcpTools } from "@substrate/contracts/agent-tools/tools";
import { realtimeKeys, type RealtimeHint } from "@substrate/contracts/realtime";

import { AccessDeniedError } from "../../../errors";
import { measureDatabaseWork } from "../../../measurement";
import { member, userAgents, entityActivity, agentRequests } from "../../../schema";
import { executionFixture } from "../../../testing/agent-work/execution";
import { detail } from "../../../testing/agent-work/mcp";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const { executeRaw, executeCommittedTool, executeAgentTool, turn, agentIdentity, fixture } =
  executionFixture(f);

test("customer activity names the acting agent but hides private identifiers from coworkers", async () => {
  const { call, actor, agentId } = await fixture();
  await f.db
    .update(userAgents)
    .set({ name: "Private sales strategist" })
    .where(eq(userAgents.id, agentId));
  const account = (
    await call("create_companies", {
      requestId: crypto.randomUUID(),
      records: [{ name: "Customer" }],
    })
  ).records[0]!.detail;
  const events = await f.db
    .select()
    .from(entityActivity)
    .where(eq(entityActivity.entityId, account.record.entityId));
  expect(events).toMatchObject([{ action: "created", actorEntityId: actor.entityId }]);
  // Bob reads the company as a workspace member; companies take no grants.
  const coworker = await agentIdentity("bob", "Coworker agent");
  const activity = (
    await executeAgentTool(
      f.db,
      coworker.identity,
      "list_activity",
      { recordId: account.record.entityId },
      turn,
    )
  ).output;
  expect(activity.items).toMatchObject([
    {
      action: "created",
      actor: { type: "agent", displayName: "Private sales strategist on behalf of Alice" },
    },
  ]);
  const serialized = JSON.stringify(activity);
  expect(serialized).not.toContain(agentId);
  expect(serialized).not.toContain(actor.entityId);
});

test("MCP contact wrappers record agent activity once per actual edit", async () => {
  const { call, actor } = await fixture();
  const create = { requestId: crypto.randomUUID(), records: [{ displayName: "Buyer" }] };
  const contact = (await call("create_contacts", create)).records[0]!.detail;
  expect((await call("create_contacts", create)).records[0]!.detail).toEqual(contact);
  const update = {
    requestId: crypto.randomUUID(),
    updates: [{ recordId: contact.record.entityId, changes: { displayName: "Updated buyer" } }],
  };
  await call("update_contacts", update);
  await call("update_contacts", update);
  const rows = await f.db
    .select()
    .from(entityActivity)
    .where(eq(entityActivity.entityId, contact.record.entityId));
  expect(rows).toHaveLength(2);
  expect(rows.every((row) => row.actorEntityId === actor.entityId)).toBe(true);
  expect(rows.find((row) => row.action === "updated")?.changedFields).toEqual(["displayName"]);
  const activity = await call("list_activity", { recordId: contact.record.entityId });
  expect(activity.items.map((row) => row.action).toSorted((a, b) => a.localeCompare(b))).toEqual([
    "created",
    "updated",
  ]);
});

test("MCP contact writes retain committed context invalidation hints", async () => {
  const { identity } = await fixture();
  const created = await executeCommittedTool(
    f.db,
    identity,
    "create_contacts",
    { requestId: crypto.randomUUID(), records: [{ displayName: "Buyer" }] },
    turn,
  );
  const contact = mcpTools.create_contacts.output.parse(created.result.output).records[0]!.detail;
  const expected: RealtimeHint = {
    audience: realtimeKeys.entity(f.orgA, contact.record.entityId),
    domain: "records",
    entityType: "contact",
    entityId: contact.record.entityId,
    location: null,
    aspects: ["detail", "activity", "related"],
  };
  expect(created.hints).toContainEqual(expected);
  const updated = await executeCommittedTool(
    f.db,
    identity,
    "update_contacts",
    {
      requestId: crypto.randomUUID(),
      updates: [{ recordId: contact.record.entityId, changes: { displayName: "Updated buyer" } }],
    },
    turn,
  );
  expect(updated.hints).toContainEqual(expected);
});

test("MCP allows ordinary unattended writes only from the leased desktop", async () => {
  const { identity } = await fixture();
  const input = { requestId: crypto.randomUUID(), records: [{ name: "Northwind" }] };
  expect(
    await rejection(
      executeAgentTool(f.db, identity, "create_companies", input, {
        ...turn,
        installationId: crypto.randomUUID(),
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await f.forActor(f.alice).companies.listCompanies()).toEqual([]);
  const { result: background } = await executeRaw(f.db, identity, "create_companies", input, {
    ...turn,
    kind: "unattended",
  });
  expect(background).toHaveProperty("output");
  expect(await f.forActor(f.alice).companies.listCompanies()).toHaveLength(1);
  expect(await f.db.select().from(agentRequests)).toHaveLength(0);
});

test("customer follow-up replay returns its stored task only while the project it names stays readable", async () => {
  const { call, project } = await fixture();
  await f.db.update(member).set({ role: "member" }).where(eq(member.id, "alice-a"));
  const bob = f.forActor(f.bob);
  const original = await bob.projects.create({ name: "Former private project" });
  await bob.permissions.grant({
    entityId: original.entityId,
    actorEntityId: f.alice,
    level: "edit",
  });
  const account = (
    await call("create_companies", {
      requestId: crypto.randomUUID(),
      records: [{ name: "Customer" }],
    })
  ).records[0]!.detail;
  const input = {
    requestId: crypto.randomUUID(),
    records: [
      {
        projectId: original.entityId,
        title: "Call buyer",
        sourceRecordId: account.record.entityId,
      },
    ],
  };
  const created = (await call("create_tasks", input)).records[0]!.detail;
  expect(created.project.id).toBe(original.entityId);
  expect((await call("create_tasks", input)).records[0]!.detail).toEqual(created);
  // The task moves to the owner's project, so it stays readable after the revoke below.
  await call("update_tasks", {
    requestId: crypto.randomUUID(),
    updates: [{ recordId: created.id, changes: { projectId: project.entityId } }],
  });
  expect((await call("create_tasks", input)).records[0]!.detail).toEqual(created);
  await bob.permissions.revoke({ entityId: original.entityId, actorEntityId: f.alice });
  expect(detail("task", await call("get_records", { recordId: created.id })).project).toEqual({
    id: project.entityId,
    name: "Work",
  });
  // The stored result still names the former project, which the agent can no longer read.
  expect(await rejection(call("create_tasks", input))).toBeInstanceOf(AccessDeniedError);
});

test("customer lists give no cursor when the last page is exactly full", async () => {
  const { call } = await fixture();
  const repos = f.forActor(f.alice);
  await repos.contacts.create({ displayName: "Buyer" });
  await repos.contacts.create({ displayName: "Second buyer" });
  expect((await call("list_contacts", { limit: 2 })).nextCursor).toBeNull();
  const page = await call("list_contacts", { limit: 1 });
  expect(page.nextCursor).not.toBeNull();
});

test("a full customer page learns that more follow from its own read", async () => {
  const { call } = await fixture();
  const repos = f.forActor(f.alice);
  for (const name of ["One", "Two"]) {
    await repos.companies.createCompany({ name });
    await repos.contacts.create({ displayName: name });
  }
  const cases = [
    ["list_contacts", {}],
    ["list_companies", {}],
  ] as const;
  // The turn's first call opens its session; measure later calls.
  await call("get_me", {});
  for (const [tool, input] of cases) {
    const full = await measureDatabaseWork(() => call(tool, { ...input, limit: 1 }));
    const all = await measureDatabaseWork(() => call(tool, { ...input, limit: 5 }));
    expect([tool, input, full.result.items.length, full.result.nextCursor !== null]).toEqual([
      tool,
      input,
      1,
      true,
    ]);
    expect([tool, input, all.result.items.length, all.result.nextCursor]).toEqual([
      tool,
      input,
      2,
      null,
    ]);
    // A full page costs no more than the whole list: no second read asks whether more follow.
    expect([tool, input, full.statements]).toEqual([tool, input, all.statements]);
  }
});
