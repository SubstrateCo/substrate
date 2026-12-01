import type { WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";
import type { McpOutput, ServerToolName } from "@substrate/contracts/agent-tools/tools";

import { AccessDeniedError, ValidationError } from "../../errors";
import { agentSubscriptions } from "../../schema";
import { hostWork } from "../../testing/agent-work";
import { setupDatabase } from "../../testing/database";
import { rejection } from "../../testing/rejection";
import { subscriptionFixture } from "../../testing/subscriptions";
import { levelRaiseRefused } from "../agent-work/subscriptions/subscriptions";
import { executeAgentTool } from "./execution";
import { expect, test } from "bun:test";

const f = setupDatabase();

async function subscriber() {
  const x = await subscriptionFixture(f);
  const host = await hostWork(f.db, x.agent.identity);
  const caller = { ...x.agentIdentity, installationId: x.agent.identity.installationId };
  const call = async <K extends ServerToolName>(
    tool: K,
    input: WorkspaceApiRequest["input"],
    turn: { turnId: string; attempt: number },
  ) => {
    const { result } = await executeAgentTool(f.db, caller, tool, input, turn);
    if ("pending" in result) throw new Error(`${tool} waits for approval`);
    // SAFETY: execution parses its payload with the output schema registered for K.
    return result.output as McpOutput<K>;
  };
  await f.messaging("alice").sendMessage(x.dm.id, "Keep an eye on the launch for me");
  const [claimed] = await x.claim();
  await host.start(claimed!.turn.id, { attempt: 1, droppedItemIds: [] });
  const main = { turnId: claimed!.turn.id, attempt: 1 };
  const subscribe = (input: WorkspaceApiRequest["input"], turn = main) =>
    call(
      "subscribe",
      { requestId: crypto.randomUUID(), instructions: "Tell me when it moves.", ...input },
      turn,
    );
  return { ...x, host, call, main, subscribe };
}

test("an agent subscribes at once, at report by default, and a repeat returns the same subscription", async () => {
  const x = await subscriber();
  const requestId = crypto.randomUUID();
  const input = {
    requestId,
    scope: "container",
    recordId: x.task.entityId,
    events: ["progress", "comments"],
    instructions: "Tell me when work on the launch moves.",
  };
  const created = await x.call("subscribe", input, x.main);
  expect(created).toMatchObject({
    created: true,
    scope: "container",
    record: { recordId: x.project.entityId, type: "project", title: "Launch" },
    events: ["progress", "comments"],
    level: "report",
    paused: false,
    createdBy: "agent",
    includeAgents: false,
  });
  // A retry of the same call replays it; a new call for the same target finds it.
  expect(await x.call("subscribe", input, x.main)).toEqual(created);
  const again = await x.subscribe({ scope: "container", recordId: x.project.entityId });
  expect(again).toMatchObject({ created: false, subscriptionId: created.subscriptionId });
  expect(again.instructions).toBe("Tell me when work on the launch moves.");
});

test("an agent cannot start above report, and names a record only for a record or container scope", async () => {
  const x = await subscriber();
  const raised = await rejection(
    x.subscribe({ scope: "record", recordId: x.task.entityId, level: "act" }),
  );
  expect(raised).toBeInstanceOf(ValidationError);
  expect(raised.message).toBe(levelRaiseRefused);
  const mixed = await rejection(
    x.subscribe({ scope: "type", recordTypes: ["task"], recordId: x.task.entityId }),
  );
  expect(mixed).toBeInstanceOf(ValidationError);
  expect(mixed.message).toContain("Leave the record out");
  const observed = await x.subscribe({ scope: "type", recordTypes: ["task"], level: "observe" });
  expect(observed).toMatchObject({ scope: "type", recordTypes: ["task"], level: "observe" });
});

test("an agent cannot subscribe to a record its owner cannot open", async () => {
  const x = await subscriber();
  const hidden = await f.forActor(f.bob).projects.create({ name: "Bob's own" });
  expect(
    await rejection(x.subscribe({ scope: "record", recordId: hidden.entityId })),
  ).toBeInstanceOf(AccessDeniedError);
});

test("update_subscription changes only the supplied fields, and lowers but never raises the level", async () => {
  const x = await subscriber();
  const created = await x.subscribe({
    scope: "record",
    recordId: x.task.entityId,
    events: ["progress"],
  });
  const update = (changes: WorkspaceApiRequest["input"]) =>
    x.call(
      "update_subscription",
      { requestId: crypto.randomUUID(), subscriptionId: created.subscriptionId, ...changes },
      x.main,
    );
  const updated = await update({ instructions: "Report risks to Friday's deadline." });
  expect(updated).toMatchObject({
    instructions: "Report risks to Friday's deadline.",
    events: ["progress"],
    level: "report",
  });
  expect((await update({ level: "observe" })).level).toBe("observe");
  const raised = await rejection(update({ level: "report" }));
  expect(raised).toBeInstanceOf(ValidationError);
  expect(raised.message).toBe(levelRaiseRefused);
  const empty = await rejection(update({}));
  expect(empty).toBeInstanceOf(ValidationError);
  expect(empty.message).toContain("Supply at least one");
  expect(await update({ paused: true })).toMatchObject({ paused: true, pauseReason: "agent" });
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
      groups: ["content"],
      level: "report",
      status: "active",
      createdBy: "agent",
      instructions: "Theirs.",
      destinationConversationId: x.dm.id,
    })
    .returning();
  const unknown = await rejection(
    x.call("unsubscribe", { requestId: crypto.randomUUID(), subscriptionId: theirs!.id }, x.main),
  );
  expect(unknown).toBeInstanceOf(ValidationError);
  expect(unknown.message).toContain("list_subscriptions");
  expect(
    await x.call(
      "unsubscribe",
      { requestId: crypto.randomUUID(), subscriptionId: own.subscriptionId },
      x.main,
    ),
  ).toEqual({ deleted: true });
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

test("a subscription turn at observe still manages its subscription; a helper cannot subscribe", async () => {
  const x = await subscriber();
  const created = await x.subscribe({
    scope: "record",
    recordId: x.task.entityId,
    level: "observe",
  });
  const observing = await x.turn(x.turnIn({ id: created.subscriptionId }));
  expect(
    await x.call(
      "update_subscription",
      {
        requestId: crypto.randomUUID(),
        subscriptionId: created.subscriptionId,
        instructions: "Read quietly.",
      },
      observing,
    ),
  ).toMatchObject({ instructions: "Read quietly." });

  await x.call("start_helper", { requestId: crypto.randomUUID(), task: "Look around" }, x.main);
  const [helper] = await x.claim();
  await x.host.start(helper!.turn.id, { attempt: 1, droppedItemIds: [] });
  const refused = await rejection(
    x.subscribe(
      { scope: "record", recordId: x.task.entityId },
      { turnId: helper!.turn.id, attempt: 1 },
    ),
  );
  expect(refused).toBeInstanceOf(ValidationError);
  expect(refused.message).toContain("Helpers cannot");
});
