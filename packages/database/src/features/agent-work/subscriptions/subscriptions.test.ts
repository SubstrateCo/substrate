import { subscriptionLimits } from "@substrate/contracts/agent-work";

import { AccessDeniedError, ValidationError } from "../../../errors";
import { agentSubscriptions } from "../../../schema";
import { subscriptionFixture } from "../../../testing/agent-work/subscriptions";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { endDeletedAgentWork } from "../turns/stop";
import {
  includeAgentsRefused,
  levelRaiseRefused,
  updateSubscription,
  type SubscriptionRow,
} from "./subscriptions";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

async function refused(work: Promise<unknown>, message: string) {
  const error = await rejection(work);
  expect(error).toBeInstanceOf(ValidationError);
  expect(error.message).toBe(message);
}

test("an agent subscribes at once, but only its owner raises the level or includes agents", async () => {
  const x = await subscriptionFixture(f);
  const record = { scope: "record" as const, recordId: x.task.entityId, instructions: "Watch." };
  await refused(x.subscribe({ ...record, level: "propose" }, "agent"), levelRaiseRefused);
  await refused(x.subscribe({ ...record, includeAgents: true }, "agent"), includeAgentsRefused);

  const created = await x.subscribe({ ...record, level: "observe" }, "agent");
  expect(created).toMatchObject({
    status: "active",
    level: "observe",
    createdBy: "agent",
    groups: ["lifecycle", "responsibility", "progress", "content", "related", "comments"],
    destinationConversationId: x.dm.id,
  });
  const update = (
    row: SubscriptionRow,
    changes: Parameters<typeof updateSubscription>[2],
    caller: "agent" | "owner",
  ) => x.run((tx) => updateSubscription(tx, row, changes, caller));
  await refused(update(created, { level: "report" }, "agent"), levelRaiseRefused);
  await refused(update(created, { includeAgents: true }, "agent"), includeAgentsRefused);

  const raised = await update(created, { level: "act", includeAgents: true }, "owner");
  expect(raised).toMatchObject({ level: "act", includeAgents: true });
  const lowered = await update(raised, { level: "report", includeAgents: false }, "agent");
  expect(lowered).toMatchObject({ level: "report", includeAgents: false });
});

test("instructions longer than the limit are refused on subscribe and on update", async () => {
  const x = await subscriptionFixture(f);
  const record = { scope: "record" as const, recordId: x.task.entityId };
  const tooLong = "x".repeat(subscriptionLimits.instructions + 1);
  const message = `Keep instructions to ${subscriptionLimits.instructions} characters or fewer.`;
  await refused(x.subscribe({ ...record, instructions: tooLong }, "agent"), message);
  const created = await x.subscribe({ ...record, instructions: "Watch." }, "agent");
  await refused(
    x.run((tx) => updateSubscription(tx, created, { instructions: tooLong }, "owner")),
    message,
  );
  const [row] = await f.db
    .select({ instructions: agentSubscriptions.instructions })
    .from(agentSubscriptions)
    .where(eq(agentSubscriptions.id, created.id));
  expect(row).toEqual({ instructions: "Watch." });
});

test("the same target returns the existing subscription, and each agent has a limit", async () => {
  const x = await subscriptionFixture(f);
  const first = await x.subscribe(
    { scope: "type", recordTypes: ["task", "deal"], instructions: "A" },
    "agent",
  );
  const again = await x.subscribe(
    { scope: "type", recordTypes: ["deal", "task"], instructions: "B" },
    "agent",
  );
  expect(again.id).toBe(first.id);
  expect(again.instructions).toBe("A");

  await f.db.insert(agentSubscriptions).values(
    Array.from({ length: subscriptionLimits.perAgent - 1 }, () => ({
      ...x.agentRef,
      scope: "type" as const,
      entityTypes: ["project" as const],
      groups: ["lifecycle" as const],
      status: "active" as const,
      createdBy: "agent" as const,
      instructions: "Filler",
      destinationConversationId: x.dm.id,
    })),
  );
  const error = await rejection(
    x.subscribe({ scope: "record", recordId: x.task.entityId, instructions: "One more" }, "agent"),
  );
  expect(error).toBeInstanceOf(ValidationError);
});

test("an agent cannot subscribe to a record its owner cannot read, nor resume its owner's pause", async () => {
  const x = await subscriptionFixture(f);
  const bob = f.forActor(f.bob);
  const hidden = await bob.projects.create({ name: "Bob's own" });
  expect(
    await rejection(
      x.subscribe({ scope: "container", recordId: hidden.entityId, instructions: "Spy" }, "agent"),
    ),
  ).toBeInstanceOf(AccessDeniedError);

  const created = await x.subscribe(
    { scope: "record", recordId: x.task.entityId, instructions: "Watch." },
    "agent",
  );
  const paused = await x.run((tx) => updateSubscription(tx, created, { paused: true }, "owner"));
  expect(paused).toMatchObject({ status: "paused", pauseReason: "owner" });
  expect(
    await rejection(x.run((tx) => updateSubscription(tx, paused, { paused: false }, "agent"))),
  ).toBeInstanceOf(ValidationError);
});

test("deleting an agent removes its subscriptions", async () => {
  const x = await subscriptionFixture(f);
  await x.subscribe({ scope: "record", recordId: x.task.entityId, instructions: "Watch." });
  await x.run((tx) => endDeletedAgentWork(tx, x.agent.agentId));
  expect(
    await f.db
      .select()
      .from(agentSubscriptions)
      .where(eq(agentSubscriptions.userAgentId, x.agent.agentId)),
  ).toEqual([]);
});
