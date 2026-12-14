import { sessionKeys } from "@substrate/contracts/agent-work";
import { defaultExecutionLimits } from "@substrate/contracts/agents";

import { userAgentActor } from "../../../core/actors/provisioning/provisioning";
import { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, ValidationError } from "../../../errors";
import {
  agentSessions,
  agentTurns,
  agentWorkItems,
  entities,
  messagingParticipants,
  userAgents,
} from "../../../schema";
import { ownedAgent } from "../../../testing/agent-work/agents";
import { hostFixture } from "../../../testing/agent-work/host";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { recordActivities } from "../../activity/activity";
import { submitReflect } from "../../agent-work/host/submit";
import { requireOwnedAgent } from "../../agent-work/owner/views";
import { statusViews } from "../../agent-work/status/status";
import { createAgentRepository } from "../../agents/repository";
import { assistantDm, externalAssistant, inboxOf, joinConversation } from "../inbox/test-support";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const owner = () => ({ userId: "alice", organizationId: f.orgA });

test("an external agent is never claimed, adopted or given a turn, even with a queued item", async () => {
  const x = await hostFixture(f);
  const assistant = await externalAssistant(f);
  // Admission never queues work for it. A forced item shows that the host paths refuse it anyway.
  const session = await x.session(
    { key: sessionKeys.routine(crypto.randomUUID()), kind: "routine" },
    { agentId: assistant.id, actorId: assistant.actorId },
  );
  await x.item(session, {
    source: "routine",
    routineId: crypto.randomUUID(),
    revision: 1,
    scheduledAt: new Date().toISOString(),
  });
  expect(await x.claim()).toEqual([]);
  const [row] = await f.db
    .select({ home: userAgents.homeDeviceId })
    .from(userAgents)
    .where(eq(userAgents.id, assistant.id));
  expect(row).toEqual({ home: null });
  expect(await f.db.select().from(agentTurns)).toEqual([]);
  // A host cannot submit work for it.
  expect(
    await rejection(submitReflect(f.db, x.identity, { userAgentId: assistant.id, through: "x" })),
  ).toBeInstanceOf(AccessDeniedError);
});

test("an owner's message or record change reaches an external agent as an inbox item, never as a work item", async () => {
  const assistant = await externalAssistant(f);
  const agent = await ownedAgent(f);
  const alice = f.messaging("alice");
  // A direct message.
  await alice.sendMessage((await assistantDm(f, assistant)).id, "Draft the brief");
  // A mention of both kinds of agent in one channel: each reaches only its own kind's path.
  const channel = await alice.createConversation({ kind: "channel", name: "launch" });
  await joinConversation(f, channel.id, assistant);
  await f.db.insert(messagingParticipants).values({
    organizationId: f.orgA,
    conversationId: channel.id,
    actorEntityId: agent.actorId,
    actorType: "agent",
  });
  await alice.sendMessage(
    channel.id,
    `@[agent:${assistant.actorId}] @[agent:${agent.actorId}] plan it`,
  );
  // The owner makes it responsible for a task.
  const project = await f.forActor(f.alice).projects.create({ name: "Launch" });
  const task = await f.forActor(f.alice).tasks.create({
    projectEntityId: project.entityId,
    title: "Ship",
  });
  await f.db
    .update(entities)
    .set({ responsibleActorEntityId: assistant.actorId })
    .where(eq(entities.entityId, task.entityId));
  await f.db.transaction((tx) =>
    recordActivities(
      new RepositoryContext(tx, { organizationId: f.orgA, actorEntityId: f.alice }),
      [{ entityId: task.entityId, action: "assignee_changed" }],
    ),
  );

  expect((await inboxOf(f, assistant.id)).map((item) => item.reason)).toEqual([
    "direct_message",
    "mention",
    "record_responsible",
  ]);
  const work = await f.db.select({ agent: agentWorkItems.userAgentId }).from(agentWorkItems);
  expect(work).toEqual([{ agent: agent.agentId }]);
  expect(
    await f.db.select().from(agentSessions).where(eq(agentSessions.userAgentId, assistant.id)),
  ).toEqual([]);
});

test("the agents' list covers both kinds; harness settings, status and owner work read harness agents only", async () => {
  const assistant = await externalAssistant(f);
  const agent = await ownedAgent(f);
  const agents = createAgentRepository(f.db, "alice", undefined, f.orgA);
  expect(
    (await agents.list()).agents
      .map((row) => [row.id, row.kind])
      .sort(([a], [b]) => a!.localeCompare(b!)),
  ).toEqual(
    [
      [assistant.id, "external"],
      [agent.agentId, "harness"],
    ].sort(([a], [b]) => a!.localeCompare(b!)),
  );
  // The list is one for both kinds; its run settings are a harness agent's.
  expect((await agents.list()).runSettings.map((row) => row.agentId)).toEqual([agent.agentId]);
  // A kind's own fields change only an agent of that kind.
  const names = (await agents.list()).agents.map((row) => row.name);
  for (const write of [
    () => agents.updateAgent({ id: assistant.id, name: "Muse", harness: "claude" }),
    () => agents.updateAgent({ id: assistant.id, model: null }),
    () => agents.updateAgent({ id: assistant.id, isDefault: true }),
    () => agents.updateAgent({ id: assistant.id, executionLimits: defaultExecutionLimits }),
    () => agents.updateAgent({ id: agent.agentId, name: "Atlas", label: "Work" }),
  ])
    expect(await rejection(write())).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(agents.updateAgent({ id: agent.agentId, label: "Work" }))).toBeInstanceOf(
    ValidationError,
  );
  expect((await agents.list()).agents.map((row) => row.name)).toEqual(names);
  expect((await statusViews(f.db, owner())).map((view) => view.userAgentId)).toEqual([
    agent.agentId,
  ]);
  expect(await rejection(requireOwnedAgent(f.db, owner(), assistant.id))).toBeInstanceOf(
    AccessDeniedError,
  );
  // Routines and owner subscriptions read the agent's actor as a harness agent's.
  expect(
    await rejection(
      userAgentActor(f.db, { ...owner(), userAgentId: assistant.id, kind: "harness" }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  // The row is untouched, and it is still an agent of its owner, with its ordinary actor.
  expect((await userAgentActor(f.db, { ...owner(), userAgentId: assistant.id })).entityId).toBe(
    assistant.actorId,
  );
});
