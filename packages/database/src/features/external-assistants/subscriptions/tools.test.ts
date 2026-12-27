import { eventGroups } from "@substrate/contracts/activity";
import { coreAppIds } from "@substrate/contracts/apps";
import type {
  ExternalToolName,
  ExternalToolOutput,
} from "@substrate/contracts/external-assistants/tools";

import { AppDisabledError, ValidationError } from "../../../errors";
import { agentSubscriptions, idempotentRequests, userAgents } from "../../../schema";
import { ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries } from "../../../testing/queries";
import { rejection } from "../../../testing/rejection";
import { externalToolCatalog } from "../execution/catalog";
import { assistantSettings } from "../identity/test-support";
import { callAs, subscribedAssistant } from "./test-support";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

const subscriptionTools = [
  "create_subscriptions",
  "update_subscriptions",
  "delete_subscriptions",
  "list_subscriptions",
];

test("disabled Tasks blocks new and cached watches and stops task delivery", async () => {
  const x = await subscribedAssistant(f);
  const watch = { requestId: crypto.randomUUID(), scope: "type", recordTypes: ["task"] };
  const created = await x.subscribe(watch);
  const record = await x.subscribe({ scope: "record", recordId: x.task.entityId });
  await f.db
    .update(userAgents)
    .set({ disabledApps: ["tasks"] })
    .where(eq(userAgents.id, x.assistant.id));
  await x.alice.tasks.update(x.task.entityId, { title: "Private" });
  expect(await x.items()).toEqual([]);
  expect(await rejection(x.subscribe(watch))).toBeInstanceOf(AppDisabledError);
  expect(
    await rejection(
      callAs(f, x.assistant, "update_subscriptions", {
        requestId: crypto.randomUUID(),
        subscriptionId: record.subscriptionId,
        instructions: "Changed",
      }),
    ),
  ).toBeInstanceOf(AppDisabledError);
  expect((await x.reload(record.subscriptionId)).instructions).toEqual(record.instructions);
  expect(
    await rejection(x.subscribe({ scope: "record", recordId: x.task.entityId })),
  ).toBeInstanceOf(AppDisabledError);
  expect(await rejection(x.subscribe({ scope: "type", recordTypes: ["project"] }))).toBeInstanceOf(
    AppDisabledError,
  );
  const allowed = await x.subscribe({ scope: "type", recordTypes: ["contact"] });
  expect(await callAs(f, x.assistant, "list_subscriptions", {})).toMatchObject({
    items: [{ subscriptionId: allowed.subscriptionId }],
  });
  expect(
    (await f.db.select({ id: agentSubscriptions.id }).from(agentSubscriptions))
      .map((row) => row.id)
      .sort(),
  ).toEqual([created.subscriptionId, record.subscriptionId, allowed.subscriptionId].sort());
});

test("subscribe, list, update and unsubscribe round trip; a replay returns the first result", async () => {
  const x = await subscribedAssistant(f);
  const call = <T>(name: ExternalToolName, input: Record<string, string | boolean | string[]>) =>
    callAs<T>(f, x.assistant, name, input);
  const input = {
    requestId: crypto.randomUUID(),
    scope: "record",
    recordId: x.task.entityId,
    instructions: "Tell me when the launch task moves.",
  };
  const created = await call<ExternalToolOutput<"create_subscriptions">["records"][number]>(
    "create_subscriptions",
    input,
  );
  expect(created).toMatchObject({
    scope: "record",
    record: { recordId: x.task.entityId, type: "task", title: "Ship" },
    conversation: null,
    events: [...eventGroups],
    notDelivered: [],
    stopOnCompletion: false,
    paused: false,
    instructions: input.instructions,
    createdBy: "agent",
    figures: expect.objectContaining({ eventsMatched: 0, turns: 0 }),
    lastFiredAt: null,
    created: true,
  });
  expect(await call("create_subscriptions", input)).toEqual(created);
  // A new request for the same target returns the subscription unchanged.
  expect(
    await call<ExternalToolOutput<"create_subscriptions">["records"][number]>(
      "create_subscriptions",
      {
        ...input,
        requestId: crypto.randomUUID(),
      },
    ),
  ).toMatchObject({ subscriptionId: created.subscriptionId, created: false });
  // The agents' subscription, of an external agent: its events reach the inbox, numbered from 0.
  expect(await f.db.select().from(agentSubscriptions)).toEqual([
    expect.objectContaining({
      id: created.subscriptionId,
      userAgentId: x.assistant.id,
      destinationConversationId: null,
      itemSequence: 0,
    }),
  ]);

  const { created: _, ...view } = created;
  expect(await call("list_subscriptions", {})).toEqual({ items: [view], nextCursor: null });

  const paused = await call<ExternalToolOutput<"update_subscriptions">["records"][number]>(
    "update_subscriptions",
    {
      requestId: crypto.randomUUID(),
      subscriptionId: created.subscriptionId,
      events: ["progress"],
      paused: true,
    },
  );
  expect(paused).toMatchObject({ events: ["progress"], paused: true, pauseReason: "agent" });
  expect(paused.notDelivered).toHaveLength(eventGroups.length - 1);
  await x.alice.tasks.update(x.task.entityId, { status: "in_progress" });
  expect(await x.items()).toEqual([]);
  const resumed = await call<ExternalToolOutput<"update_subscriptions">["records"][number]>(
    "update_subscriptions",
    {
      requestId: crypto.randomUUID(),
      subscriptionId: created.subscriptionId,
      paused: false,
    },
  );
  expect(resumed).toMatchObject({ paused: false, pauseReason: null });

  const unsubscribe = { requestId: crypto.randomUUID(), subscriptionId: created.subscriptionId };
  const deleted = await call("delete_subscriptions", unsubscribe);
  expect(deleted).toEqual({ subscriptionId: created.subscriptionId, deleted: true });
  // The retry finds its stored result, although the subscription is gone.
  expect(await call("delete_subscriptions", unsubscribe)).toEqual(deleted);
  expect(await call("list_subscriptions", {})).toEqual({ items: [], nextCursor: null });
  const gone = await rejection(
    call("delete_subscriptions", { ...unsubscribe, requestId: crypto.randomUUID() }),
  );
  expect(gone).toBeInstanceOf(ValidationError);
  expect(gone.message).toContain("list_subscriptions");
  expect((await f.db.select().from(idempotentRequests)).map((row) => row.operation).sort()).toEqual(
    [
      "create_subscriptions",
      "create_subscriptions",
      "delete_subscriptions",
      "update_subscriptions",
      "update_subscriptions",
    ],
  );
});

test("external subscription batches are ordered, atomic and replay their complete result", async () => {
  const x = await subscribedAssistant(f);
  const input = {
    requestId: crypto.randomUUID(),
    records: [
      { scope: "record", recordId: x.task.entityId, instructions: "Task." },
      { scope: "container", recordId: x.project.entityId, instructions: "Project." },
    ],
  };
  const created = await callAs<ExternalToolOutput<"create_subscriptions">>(
    f,
    x.assistant,
    "create_subscriptions",
    input,
  );
  expect(created.records.map((watch) => watch.record?.recordId)).toEqual([
    x.task.entityId,
    x.project.entityId,
  ]);
  expect(created.records.map((watch) => watch.destination)).toEqual([null, null]);
  expect(await callAs(f, x.assistant, "create_subscriptions", input)).toEqual(created);
  const ids = created.records.map((watch) => watch.subscriptionId);
  const before = await f.db.select().from(agentSubscriptions);
  expect(
    await rejection(
      callAs(f, x.assistant, "update_subscriptions", {
        requestId: crypto.randomUUID(),
        updates: [
          { recordId: ids[0]!, changes: { paused: true } },
          {
            recordId: ids[1]!,
            changes: { destination: { conversationId: crypto.randomUUID(), threadId: null } },
          },
        ],
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  expect(await f.db.select().from(agentSubscriptions)).toEqual(before);
  const removal = { requestId: crypto.randomUUID(), recordIds: ids };
  const deleted = await callAs<ExternalToolOutput<"delete_subscriptions">>(
    f,
    x.assistant,
    "delete_subscriptions",
    removal,
  );
  expect(deleted.records).toEqual(ids.map((subscriptionId) => ({ subscriptionId, deleted: true })));
  expect(await callAs(f, x.assistant, "delete_subscriptions", removal)).toEqual(deleted);
  expect(await f.db.select().from(agentSubscriptions)).toEqual([]);
});

test("the owner sees, pauses and deletes an assistant's subscriptions as an agent's, and the assistant cannot resume the owner's pause", async () => {
  const x = await subscribedAssistant(f);
  const subscription = await x.subscribe({ scope: "record", recordId: x.task.entityId });
  const owner = await ownerAgentWork(f.db, { userId: "alice", organizationId: f.orgA });
  expect(await owner.listSubscriptions(x.assistant.id)).toEqual([
    expect.objectContaining({
      id: subscription.subscriptionId,
      createdBy: "agent",
      destination: null,
      nextRun: null,
    }),
  ]);
  const paused = await owner.updateSubscription(subscription.subscriptionId, { paused: true });
  expect(paused.result).toMatchObject({ status: "paused", pauseReason: "owner" });
  const resume = await rejection(
    callAs(f, x.assistant, "update_subscriptions", {
      requestId: crypto.randomUUID(),
      subscriptionId: subscription.subscriptionId,
      paused: false,
    }),
  );
  expect(resume).toBeInstanceOf(ValidationError);
  expect(resume.message).toContain("Only your owner can resume it");
  await x.alice.tasks.update(x.task.entityId, { title: "While paused" });
  expect(await x.items()).toEqual([]);
  await owner.deleteSubscription(subscription.subscriptionId);
  expect(await owner.listSubscriptions(x.assistant.id)).toEqual([]);
});

test("an owner adds a subscription for the assistant, which reaches its inbox", async () => {
  const x = await subscribedAssistant(f);
  const owner = await ownerAgentWork(f.db, { userId: "alice", organizationId: f.orgA });
  const { result: created } = await owner.createSubscription({
    userAgentId: x.assistant.id,
    scope: "record",
    recordId: x.task.entityId,
    instructions: "Tell me about the launch.",
  });
  expect(created).toMatchObject({ createdBy: "owner", destination: null });
  await x.alice.tasks.update(x.task.entityId, { title: "Moved" });
  expect((await x.items()).map((item) => item.sourceRef.subscriptionId)).toEqual([created.id]);
});

test("the owner's list of an assistant's subscriptions reads no runs: it has none", async () => {
  const x = await subscribedAssistant(f);
  await x.subscribe({ scope: "record", recordId: x.task.entityId });
  await x.alice.tasks.update(x.task.entityId, { title: "Moved" });
  const recorded = recordQueries();
  const owner = await ownerAgentWork(recorded.db, { userId: "alice", organizationId: f.orgA });
  recorded.queries.length = 0;
  const [view] = await owner.listSubscriptions(x.assistant.id);
  expect(view).toMatchObject({ figures: { eventsMatched: 1, turns: 0 }, nextRun: null });
  const runReads = recorded.queries.filter((query) =>
    /"agent_turns"|"agent_work_items"|"agent_requests"/.test(query),
  );
  expect(runReads).toEqual([]);
});

test("removing the assistant deletes its subscriptions, as deleting an agent does", async () => {
  const x = await subscribedAssistant(f);
  await x.subscribe({ scope: "record", recordId: x.task.entityId });
  await assistantSettings(f.db, "alice", f.orgA).remove(x.assistant.id);
  expect(await f.db.select().from(agentSubscriptions)).toEqual([]);
});

test("the subscription tools are direct tools; search and execute cannot reach the agents' tools of their names", () => {
  for (const apps of [[...coreAppIds], []]) {
    const catalog = externalToolCatalog(apps);
    for (const name of subscriptionTools) {
      expect(catalog.direct.has(name)).toBe(true);
      expect(catalog.server.has(name)).toBe(false);
    }
  }
});
