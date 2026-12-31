import type { WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";
import type { McpOutput, ServerToolName } from "@substrate/contracts/agent-tools/tools";
import { createTable, mutateRows, type MutateRows } from "@substrate/contracts/tables/input";

import { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, ValidationError } from "../../../errors";
import { agentSubscriptions, organizationApps, storedFiles, userAgents } from "../../../schema";
import { hostWork } from "../../../testing/agent-work/agent-work";
import { subscriptionFixture } from "../../../testing/agent-work/subscriptions";
import { executeAgentTool, unexpectedFileReader } from "../../../testing/agent-work/tool-execution";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { fireDueReviews } from "../../agent-work/subscriptions/review/review";
import { tablesRepository } from "../../tables/repository";
import { executeOwnerInstruction } from "../execution/execution";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("a weekly review can ask its owner a question without gaining broader tools", async () => {
  const x = await subscriptionFixture(f);
  const watch = await x.subscribe({
    scope: "record",
    recordId: x.task.entityId,
    instructions: "Watch",
  });
  await f.db
    .update(userAgents)
    .set({ proactiveEnabled: false })
    .where(eq(userAgents.id, x.agent.agentId));
  await f.db
    .update(agentSubscriptions)
    .set({ lastEventAt: new Date(), eventsMatched: 1 })
    .where(eq(agentSubscriptions.id, watch.id));
  await x.run((tx) => fireDueReviews(tx));
  const [claimed] = await x.claim();
  const context = { turnId: claimed!.turn.id, attempt: 1 };
  const host = await hostWork(f.db, x.agent.identity);
  await host.start(context.turnId, { attempt: 1, droppedItemIds: [] });
  const caller = { ...x.agentIdentity, installationId: x.agent.identity.installationId };
  const call = (tool: ServerToolName, input: WorkspaceApiRequest["input"]) =>
    executeAgentTool(f.db, caller, tool, input, context);
  expect(await rejection(call("get_records", { recordId: x.task.entityId }))).toBeInstanceOf(
    ValidationError,
  );
  expect(
    await rejection(
      call("wake_me", { requestId: crypto.randomUUID(), afterMinutes: 15, note: "Again" }),
    ),
  ).toBeInstanceOf(ValidationError);
  expect(
    (
      await call("update_subscriptions", {
        requestId: crypto.randomUUID(),
        updates: [{ recordId: watch.id, changes: { instructions: "Only progress." } }],
      })
    ).result,
  ).toMatchObject({ output: { records: [{ instructions: "Only progress." }] } });
  const digest = { requestId: crypto.randomUUID(), body: "Narrowed the launch watch." };
  const sent = await call("reply", digest);
  expect(sent.result).toMatchObject({ output: { conversationId: x.dm.id } });
  expect((await call("reply", digest)).result).toEqual(sent.result);
  const fileId = crypto.randomUUID();
  await f.db.insert(storedFiles).values({
    id: fileId,
    organizationId: f.orgA,
    uploadedByActorEntityId: x.agent.actorId,
    purpose: "file",
    filename: "watch-evidence.txt",
    contentType: "text/plain",
    size: 6,
    objectKey: `objects/${crypto.randomUUID()}`,
    sha256: "a".repeat(64),
  });
  const question = await call("reply", {
    requestId: crypto.randomUUID(),
    body: "Should I keep this watch?",
    ask: { question: "Keep watching?", options: [{ label: "Keep" }, { label: "Remove" }] },
    attachments: [{ type: "uploaded_file", fileId }],
  });
  expect(question.result).toMatchObject({
    output: {
      conversationId: x.dm.id,
      questionId: expect.any(String),
      attachments: [{ filename: "watch-evidence.txt" }],
    },
  });
});

async function subscriber() {
  const x = await subscriptionFixture(f);
  const host = await hostWork(f.db, x.agent.identity);
  const caller = { ...x.agentIdentity, installationId: x.agent.identity.installationId };
  const callBatch = async <K extends ServerToolName>(
    tool: K,
    input: WorkspaceApiRequest["input"],
    turn: { turnId: string; attempt: number },
  ) => {
    const { result } =
      tool === "create_subscriptions" ||
      tool === "update_subscriptions" ||
      tool === "delete_subscriptions"
        ? await executeOwnerInstruction(
            f.db,
            x.owner,
            caller,
            tool,
            input,
            turn,
            unexpectedFileReader,
          )
        : await executeAgentTool(f.db, caller, tool, input, turn);
    if ("pending" in result) throw new Error(`${tool} waits for approval`);
    // SAFETY: execution parses its payload with the output schema registered for K.
    return result.output as McpOutput<K>;
  };
  const call = async <K extends ServerToolName>(
    tool: K,
    input: WorkspaceApiRequest["input"],
    turn: { turnId: string; attempt: number },
  ) => {
    const { requestId, subscriptionId, ...changes } = input;
    let batch = input;
    if (tool === "create_subscriptions") batch = { requestId: requestId!, records: [changes] };
    else if (tool === "update_subscriptions")
      batch = { requestId: requestId!, updates: [{ recordId: subscriptionId!, changes }] };
    else if (tool === "delete_subscriptions")
      batch = { requestId: requestId!, recordIds: [subscriptionId!] };
    const result = await callBatch(tool, batch, turn);
    // SAFETY: the helper wraps exactly one item for each subscription write.
    return ("records" in result ? result.records[0]! : result) as K extends
      | "create_subscriptions"
      | "update_subscriptions"
      | "delete_subscriptions"
      ? McpOutput<K> extends { records: (infer R)[] }
        ? R
        : never
      : McpOutput<K>;
  };
  await f.messaging("alice").sendMessage(x.dm.id, "Keep an eye on the launch for me");
  const [claimed] = await x.claim();
  await host.start(claimed!.turn.id, { attempt: 1, droppedItemIds: [] });
  const main = { turnId: claimed!.turn.id, attempt: 1 };
  const subscribe = (input: WorkspaceApiRequest["input"], turn = main) =>
    call(
      "create_subscriptions",
      { requestId: crypto.randomUUID(), instructions: "Tell me when it moves.", ...input },
      turn,
    );
  return { ...x, host, call, callBatch, main, subscribe };
}

test.each(
  [["row_created"], ["row_updated"], ["row_created", "row_updated"]].map((actions) => ({
    actions,
  })),
)("a table watch queues only $actions", async ({ actions }) => {
  const x = await subscriber();
  await f.db
    .insert(organizationApps)
    .values({ organizationId: f.orgA, appId: "tables", enabled: true });
  const repo = tablesRepository(
    new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice }),
  );
  const id = crypto.randomUUID();
  const table = await repo.create(
    createTable.parse({
      requestId: crypto.randomUUID(),
      name: "Leads",
      columns: [{ id, name: "Name", type: "text" }],
    }),
  );
  const watch = await x.subscribe({
    scope: "record",
    recordId: table.entityId,
    events: ["content"],
    actions,
  });
  expect(watch).toMatchObject({ actions });
  const saved = () => x.reload({ id: watch.subscriptionId });
  const listed = await x.call("list_subscriptions", {}, x.main);
  expect(listed.items).toContainEqual(
    expect.objectContaining({ subscriptionId: watch.subscriptionId, actions }),
  );
  const write = (mutation: MutateRows["mutations"][number]) =>
    repo.mutate(
      mutateRows.parse({
        requestId: crypto.randomUUID(),
        tableId: table.entityId,
        expectedSchemaVersion: 1,
        mutations: [mutation],
      }),
    );
  const [row] = (await write({ action: "create", values: { [id]: "Oak" } })).rows;
  expect((await saved()).eventsMatched).toBe(Number(actions.includes("row_created")));
  const [edited] = (
    await write({
      action: "update",
      rowId: row!.entityId,
      expectedVersion: row!.version,
      set: { [id]: "Elm" },
      clear: [],
    })
  ).rows;
  expect((await saved()).eventsMatched).toBe(actions.length);
  await write({ action: "delete", rowId: row!.entityId, expectedVersion: edited!.version });
  expect((await saved()).eventsMatched).toBe(actions.length);
  const updated = await x.call(
    "update_subscriptions",
    {
      requestId: crypto.randomUUID(),
      subscriptionId: watch.subscriptionId,
      actions: ["row_updated"],
    },
    x.main,
  );
  expect(updated).toMatchObject({ actions: ["row_updated"] });
  await write({ action: "create", values: {} });
  expect((await saved()).eventsMatched).toBe(actions.length);
  await x.call(
    "update_subscriptions",
    {
      requestId: crypto.randomUUID(),
      subscriptionId: watch.subscriptionId,
      actions: [],
    },
    x.main,
  );
  await write({ action: "create", values: {} });
  expect((await saved()).eventsMatched).toBe(actions.length + 1);
});

test("row actions require a table and reject deletion", async () => {
  const x = await subscriber();
  const input = { scope: "record", recordId: x.task.entityId, events: ["content"] };
  expect(await rejection(x.subscribe({ ...input, actions: ["row_created"] }))).toBeInstanceOf(
    ValidationError,
  );
  expect(await rejection(x.subscribe({ ...input, actions: ["row_deleted"] }))).toMatchObject({
    issues: [expect.objectContaining({ path: ["records", 0, "actions", 0] })],
  });
});

test("an agent subscribes at once, and a repeat returns the same subscription", async () => {
  const x = await subscriber();
  const requestId = crypto.randomUUID();
  const input = {
    requestId,
    scope: "container",
    recordId: x.task.entityId,
    events: ["progress", "comments"],
    instructions: "Tell me when work on the launch moves.",
  };
  const created = await x.call("create_subscriptions", input, x.main);
  expect(created).toMatchObject({
    created: true,
    scope: "container",
    record: { recordId: x.project.entityId, type: "project", title: "Launch" },
    events: ["progress", "comments"],
    paused: false,
    createdBy: "agent",
  });
  // A retry of the same call replays it; a new call for the same target finds it.
  expect(await x.call("create_subscriptions", input, x.main)).toEqual(created);
  const again = await x.subscribe({ scope: "container", recordId: x.project.entityId });
  expect(again).toMatchObject({ created: false, subscriptionId: created.subscriptionId });
  expect(again.instructions).toBe("Tell me when work on the launch moves.");
});

test("subscription batches preserve order, replay once and return no duplicated first item", async () => {
  const x = await subscriber();
  const input = {
    requestId: crypto.randomUUID(),
    records: [
      { scope: "record", recordId: x.task.entityId, instructions: "Task changes." },
      { scope: "container", recordId: x.project.entityId, instructions: "Project changes." },
    ],
  };
  const created = await x.callBatch("create_subscriptions", input, x.main);
  expect(created.records.map((record) => record.record?.recordId)).toEqual([
    x.task.entityId,
    x.project.entityId,
  ]);
  expect(Object.keys(created)).toEqual(["records"]);
  expect(await x.callBatch("create_subscriptions", input, x.main)).toEqual(created);
  expect(await f.db.select().from(agentSubscriptions)).toHaveLength(2);
  const [task, project] = created.records;
  const update: WorkspaceApiRequest["input"] = {
    requestId: crypto.randomUUID(),
    updates: [
      { recordId: project!.subscriptionId, changes: { paused: true } },
      { recordId: task!.subscriptionId, changes: { events: ["progress"] } },
    ],
  };
  const changed = await x.callBatch("update_subscriptions", update, x.main);
  expect(changed.records).toMatchObject([
    { subscriptionId: project!.subscriptionId, paused: true, instructions: "Project changes." },
    { subscriptionId: task!.subscriptionId, events: ["progress"], instructions: "Task changes." },
  ]);
  expect(await x.callBatch("update_subscriptions", update, x.main)).toEqual(changed);
  const remove = {
    requestId: crypto.randomUUID(),
    recordIds: [project!.subscriptionId, task!.subscriptionId],
  };
  const deleted = await x.callBatch("delete_subscriptions", remove, x.main);
  expect(deleted).toEqual({
    records: remove.recordIds.map((subscriptionId) => ({ subscriptionId, deleted: true })),
  });
  expect(await x.callBatch("delete_subscriptions", remove, x.main)).toEqual(deleted);
  expect(await f.db.select().from(agentSubscriptions)).toEqual([]);
});

test("a late invalid create and duplicate normalized container roll back all watches", async () => {
  const x = await subscriber();
  const hidden = await f.forActor(f.bob).projects.create({ name: "Hidden" });
  const create = (records: WorkspaceApiRequest["input"][]) =>
    x.callBatch("create_subscriptions", { requestId: crypto.randomUUID(), records }, x.main);
  const first = { scope: "container", recordId: x.task.entityId, instructions: "Watch." };
  expect(
    await rejection(
      create([first, { scope: "record", recordId: hidden.entityId, instructions: "Hidden." }]),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await f.db.select().from(agentSubscriptions)).toEqual([]);
  const duplicate = await rejection(create([first, { ...first, recordId: x.project.entityId }]));
  expect(duplicate).toBeInstanceOf(ValidationError);
  expect(duplicate.message).toContain("same container");
  expect(await f.db.select().from(agentSubscriptions)).toEqual([]);
});

test("a late invalid subscription update rolls back earlier changes and duplicate IDs are refused", async () => {
  const x = await subscriber();
  const watch = await x.subscribe({ scope: "record", recordId: x.task.entityId });
  const update = (updates: WorkspaceApiRequest["input"][]) =>
    x.callBatch("update_subscriptions", { requestId: crypto.randomUUID(), updates }, x.main);
  const first = { recordId: watch.subscriptionId, changes: { instructions: "Changed." } };
  expect(
    await rejection(update([first, { recordId: crypto.randomUUID(), changes: { paused: true } }])),
  ).toBeInstanceOf(ValidationError);
  expect((await x.reload({ id: watch.subscriptionId })).instructions).toBe(watch.instructions);
  expect(await rejection(update([first, { ...first, changes: { paused: true } }]))).toBeInstanceOf(
    ValidationError,
  );
  expect((await x.reload({ id: watch.subscriptionId })).status).toBe("active");
});

test("an owner pause on a later watch blocks a whole resume or removal batch", async () => {
  const x = await subscriber();
  const first = await x.subscribe({ scope: "record", recordId: x.task.entityId });
  const second = await x.subscribe({ scope: "container", recordId: x.project.entityId });
  await f.db
    .update(agentSubscriptions)
    .set({
      status: "paused",
      pauseReason: "owner",
      pausedAt: new Date(Date.now() + 1000),
    })
    .where(eq(agentSubscriptions.id, second.subscriptionId));
  const before = await f.db.select().from(agentSubscriptions);
  expect(
    await rejection(
      x.callBatch(
        "update_subscriptions",
        {
          requestId: crypto.randomUUID(),
          updates: [
            { recordId: first.subscriptionId, changes: { instructions: "Changed." } },
            { recordId: second.subscriptionId, changes: { paused: false } },
          ],
        },
        x.main,
      ),
    ),
  ).toBeInstanceOf(ValidationError);
  expect(await f.db.select().from(agentSubscriptions)).toEqual(before);
  expect(
    await rejection(
      x.callBatch(
        "delete_subscriptions",
        {
          requestId: crypto.randomUUID(),
          recordIds: [first.subscriptionId, second.subscriptionId],
        },
        x.main,
      ),
    ),
  ).toBeInstanceOf(ValidationError);
  expect(await f.db.select().from(agentSubscriptions)).toEqual(before);
  expect(
    await rejection(
      x.callBatch(
        "delete_subscriptions",
        {
          requestId: crypto.randomUUID(),
          recordIds: [first.subscriptionId, first.subscriptionId],
        },
        x.main,
      ),
    ),
  ).toBeInstanceOf(ValidationError);
  expect(await f.db.select().from(agentSubscriptions)).toEqual(before);
});

test("an agent names a record only for a record or container scope", async () => {
  const x = await subscriber();
  const mixed = await rejection(
    x.subscribe({ scope: "type", recordTypes: ["task"], recordId: x.task.entityId }),
  );
  expect(mixed).toBeInstanceOf(ValidationError);
  expect(mixed.message).toContain("Leave recordId out for this scope.");
  const typed = await x.subscribe({ scope: "type", recordTypes: ["task"] });
  expect(typed).toMatchObject({ scope: "type", recordTypes: ["task"] });
});

test("an agent cannot subscribe to a record its owner cannot open", async () => {
  const x = await subscriber();
  const hidden = await f.forActor(f.bob).projects.create({ name: "Bob's own" });
  expect(
    await rejection(x.subscribe({ scope: "record", recordId: hidden.entityId })),
  ).toBeInstanceOf(AccessDeniedError);
});

test("an agent subscribes to a channel, and its result names the channel without kinds of events", async () => {
  const x = await subscriber();
  const channel = await f.messaging("alice").createConversation({ kind: "channel", name: "sales" });
  const created = await x.subscribe({ scope: "conversation", conversationId: channel.id });
  expect(created).toMatchObject({
    created: true,
    scope: "conversation",
    record: null,
    conversation: { conversationId: channel.id, kind: "channel", name: "sales" },
    events: [],
    notDelivered: [],
  });
  const again = await x.subscribe({ scope: "conversation", conversationId: channel.id });
  expect(again).toMatchObject({ created: false, subscriptionId: created.subscriptionId });
});

test("an agent cannot watch a direct conversation", async () => {
  const x = await subscriber();
  const dm = await f
    .messaging("alice")
    .createConversation({ kind: "dm", emails: ["bob@example.com"] });
  expect(
    await rejection(x.subscribe({ scope: "conversation", conversationId: dm.id })),
  ).toBeInstanceOf(ValidationError);
  expect(await f.db.select().from(agentSubscriptions)).toEqual([]);
});

test("an agent creates, lists and changes a watched thread separately from its report destination", async () => {
  const x = await subscriber();
  const channel = await f
    .messaging("alice")
    .createConversation({ kind: "channel", name: "support" });
  const root = await f.messaging("alice").sendMessage(channel.id, "Report");
  const report = await f.messaging("alice").sendMessage(channel.id, "Report findings here");
  const destination = { conversationId: channel.id, threadId: report.id };
  const created = await x.subscribe({
    scope: "conversation",
    conversationId: channel.id,
    threadId: root.id,
    destination,
  });
  expect(created).toMatchObject({ threadId: root.id, destination, created: true });
  const listed = await x.call("list_subscriptions", {}, x.main);
  expect(listed.items).toEqual([expect.objectContaining({ threadId: root.id, destination })]);
  const updated = await x.call(
    "update_subscriptions",
    {
      requestId: crypto.randomUUID(),
      subscriptionId: created.subscriptionId,
      instructions: "Only report new evidence.",
    },
    x.main,
  );
  expect(updated).toMatchObject({ threadId: root.id, destination });
  const cleared = await x.call(
    "update_subscriptions",
    {
      requestId: crypto.randomUUID(),
      subscriptionId: created.subscriptionId,
      threadId: null,
    },
    x.main,
  );
  expect(cleared).toMatchObject({
    threadId: null,
    destination,
    instructions: "Only report new evidence.",
  });
});

test("update_subscriptions changes only the supplied fields", async () => {
  const x = await subscriber();
  const created = await x.subscribe({
    scope: "record",
    recordId: x.task.entityId,
    events: ["progress"],
  });
  const update = (changes: WorkspaceApiRequest["input"]) =>
    x.call(
      "update_subscriptions",
      { requestId: crypto.randomUUID(), subscriptionId: created.subscriptionId, ...changes },
      x.main,
    );
  const updated = await update({ instructions: "Report risks to Friday's deadline." });
  expect(updated).toMatchObject({
    instructions: "Report risks to Friday's deadline.",
    events: ["progress"],
  });
  const empty = await rejection(update({}));
  expect(empty).toBeInstanceOf(ValidationError);
  expect(empty.message).toContain("Supply at least one");
  expect(await update({ paused: true })).toMatchObject({ paused: true, pauseReason: "agent" });
});

test("an agent can apply an owner's requested standing-watch changes", async () => {
  const x = await subscriber();
  const created = await x.subscribe({ scope: "record", recordId: x.task.entityId });
  await f.db
    .update(agentSubscriptions)
    .set({ mode: "standing" })
    .where(eq(agentSubscriptions.id, created.subscriptionId));
  const update = (changes: WorkspaceApiRequest["input"]) =>
    x.call(
      "update_subscriptions",
      { requestId: crypto.randomUUID(), subscriptionId: created.subscriptionId, ...changes },
      x.main,
    );
  expect(await update({ events: ["content"], changedFields: ["title"] })).toMatchObject({
    events: ["content"],
    changedFields: ["title"],
  });
  expect(await update({ paused: true })).toMatchObject({ paused: true, pauseReason: "agent" });
  expect(await update({ instructions: "Report only new risks." })).toMatchObject({
    instructions: "Report only new risks.",
  });
});

test("an agent can safely edit an owner-paused watch without resuming or removing it", async () => {
  const x = await subscriber();
  const created = await x.subscribe({ scope: "record", recordId: x.task.entityId });
  await f.db
    .update(agentSubscriptions)
    .set({ status: "paused", pauseReason: "owner", pausedAt: new Date() })
    .where(eq(agentSubscriptions.id, created.subscriptionId));
  const update = (changes: WorkspaceApiRequest["input"]) =>
    x.call(
      "update_subscriptions",
      { requestId: crypto.randomUUID(), subscriptionId: created.subscriptionId, ...changes },
      x.main,
    );
  expect(await update({ events: ["progress"] })).toMatchObject({
    events: ["progress"],
    paused: true,
    pauseReason: "owner",
  });
  expect(await rejection(update({ paused: false }))).toBeInstanceOf(ValidationError);
  expect(
    await rejection(
      x.call(
        "delete_subscriptions",
        { requestId: crypto.randomUUID(), subscriptionId: created.subscriptionId },
        x.main,
      ),
    ),
  ).toBeInstanceOf(ValidationError);
  expect((await x.call("list_subscriptions", {}, x.main)).items).toMatchObject([
    { subscriptionId: created.subscriptionId, paused: true, pauseReason: "owner" },
  ]);
});

test("an agent manages only its own subscriptions, and unsubscribing deletes one", async () => {
  const x = await subscriber();
  const own = await x.subscribe({ scope: "record", recordId: x.task.entityId });
  const sibling = await x.sibling("Sibling");
  const [theirs] = await f.db
    .insert(agentSubscriptions)
    .values({
      organizationId: f.orgA,
      userAgentId: sibling.agentId,
      agentActorEntityId: sibling.actorId,
      ownerUserId: "alice",
      scope: "type",
      entityTypes: ["task"],
      filter: { groups: ["content"], changedFields: [], taskStatus: null, rootMessagesOnly: false },
      status: "active",
      createdBy: "agent",
      instructions: "Theirs.",
      destinationConversationId: x.dm.id,
    })
    .returning();
  const unknown = await rejection(
    x.call(
      "delete_subscriptions",
      { requestId: crypto.randomUUID(), subscriptionId: theirs!.id },
      x.main,
    ),
  );
  expect(unknown).toBeInstanceOf(ValidationError);
  expect(unknown.message).toContain("list_subscriptions");
  expect(
    await x.call(
      "delete_subscriptions",
      { requestId: crypto.randomUUID(), subscriptionId: own.subscriptionId },
      x.main,
    ),
  ).toEqual({ subscriptionId: own.subscriptionId, deleted: true });
  expect((await f.db.select().from(agentSubscriptions)).map((row) => row.id)).toEqual([theirs!.id]);
});

test("list_subscriptions pages the agent's subscriptions, newest first", async () => {
  const x = await subscriber();
  const second = await x.alice.tasks.create({ projectEntityId: x.project.entityId, title: "Two" });
  const made = [
    await x.subscribe({ scope: "record", recordId: x.task.entityId }),
    await x.subscribe({ scope: "record", recordId: second.entityId }),
    await x.subscribe({ scope: "type", recordTypes: ["task"] }),
  ];
  const first = await x.call("list_subscriptions", { limit: 2 }, x.main);
  expect(first.items.map((item) => item.subscriptionId)).toEqual([
    made[2]!.subscriptionId,
    made[1]!.subscriptionId,
  ]);
  const rest = await x.call("list_subscriptions", { limit: 2, cursor: first.nextCursor }, x.main);
  expect(rest).toMatchObject({
    items: [{ subscriptionId: made[0]!.subscriptionId }],
    nextCursor: null,
  });
});

test("a subscription made in the owner's direct conversation reports in the thread that asked", async () => {
  const x = await subscriber();
  await x.subscribe({ scope: "record", recordId: x.task.entityId });
  const [asked] = await f.messaging("alice").listMessages(x.dm.id);
  const [row] = await f.db.select().from(agentSubscriptions);
  expect(row).toMatchObject({ destinationConversationId: x.dm.id, destinationThreadId: asked!.id });
});

test("a subscription created from a DM replies in its explicit destination thread", async () => {
  const x = await subscriber();
  const channel = await f
    .messaging("alice")
    .createConversation({ kind: "channel", name: "support" });
  const root = await f
    .messaging("alice")
    .sendMessage(channel.id, "Investigate the unexpected panel");
  const destination = { conversationId: channel.id, threadId: root.id };
  const created = await x.subscribe({
    scope: "conversation",
    conversationId: channel.id,
    instructions: "Resume the investigation when the answer arrives. Report in this thread.",
    destination,
  });
  expect(created).toMatchObject({ destination });
  await f.db
    .update(agentSubscriptions)
    .set({ mode: "standing" })
    .where(eq(agentSubscriptions.id, created.subscriptionId));
  await x.host.finish(x.main.turnId, {
    attempt: 1,
    status: "completed",
    outcome: "silent",
    error: null,
    attentionReason: null,
    interruption: null,
    consumedItemIds: [],
    stillQueuedItemIds: [],
    usage: null,
  });
  await f.messaging("alice").sendMessage(channel.id, "Cmd+Q removes the panel.", root.id);
  const [claimed] = await x.claim({}, new Date(Date.now() + 10 * 60_000));
  await x.host.start(claimed!.turn.id, { attempt: 1, droppedItemIds: [] });
  expect(
    await x.call(
      "reply",
      {
        requestId: crypto.randomUUID(),
        body: "Shared report",
        to: { conversationId: x.dm.id },
        topLevel: true,
      },
      { turnId: claimed!.turn.id, attempt: 1 },
    ),
  ).toMatchObject({ conversationId: x.dm.id });
  await f.db
    .update(userAgents)
    .set({ proactiveEnabled: false })
    .where(eq(userAgents.id, x.agent.agentId));
  const sent = await x.call(
    "reply",
    { requestId: crypto.randomUUID(), body: "The answer supports the overlay diagnosis." },
    { turnId: claimed!.turn.id, attempt: 1 },
  );
  expect(sent).toMatchObject(destination);
});

test("a subscription destination must be visible and name a root in that conversation", async () => {
  const x = await subscriber();
  const channel = await f
    .messaging("alice")
    .createConversation({ kind: "channel", name: "support" });
  const root = await f.messaging("alice").sendMessage(channel.id, "Investigate");
  const hidden = await f
    .messaging("bob")
    .createConversation({ kind: "channel", name: "private", private: true });
  expect(
    await rejection(
      x.subscribe({
        scope: "conversation",
        conversationId: channel.id,
        destination: { conversationId: hidden.id, threadId: null },
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(
      x.subscribe({
        scope: "conversation",
        conversationId: channel.id,
        destination: { conversationId: x.dm.id, threadId: root.id },
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  const reply = await f.messaging("alice").sendMessage(channel.id, "Answer", root.id);
  expect(
    await rejection(
      x.subscribe({
        scope: "conversation",
        conversationId: channel.id,
        destination: { conversationId: channel.id, threadId: reply.id },
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  expect(await f.db.select().from(agentSubscriptions)).toEqual([]);
});
