import { sessionKeys } from "@substrate/contracts/agent-work";

import { ensureUserAgentActor } from "../../../core/actors/provisioning/provisioning";
import { agentTurns, member, messagingMessages, messagingParticipants } from "../../../schema";
import { hostWork } from "../../../testing/agent-work/agent-work";
import { hostFixture } from "../../../testing/agent-work/host";
import { insertTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { executeAgentTool } from "../execution/execution";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("list_my_work pages only this agent's finished work, with current owner visibility", async () => {
  const x = await hostFixture(f);
  const host = await hostWork(f.db, x.agent.identity);
  const hidden = await x.bob.createConversation({
    kind: "channel",
    private: true,
    name: "Private",
  });
  const root = await x.bob.sendMessage(hidden.id, "Private plan");
  const hiddenTurn = await insertTurn(f.db, x.agent, {
    key: sessionKeys.thread(root.id),
    kind: "interactive",
    origin: { conversationId: hidden.id, threadId: root.id },
  });
  await f.db
    .update(agentTurns)
    .set({
      status: "completed",
      finishedAt: new Date(Date.now() - 60_000),
      outcome: "replied",
    })
    .where(eq(agentTurns.id, hiddenTurn.id));
  await f.db.insert(messagingParticipants).values({
    conversationId: hidden.id,
    organizationId: f.orgA,
    actorEntityId: x.agent.actorId,
    actorType: "agent",
    leftAt: new Date(),
  });
  await f.db.insert(messagingMessages).values({
    authorOrganizationId: f.orgA,
    conversationId: hidden.id,
    authorActorEntityId: x.agent.actorId,
    body: "Private output",
    originTurnId: hiddenTurn.id,
  });

  const sibling = await x.sibling("Sibling");
  const siblingTurn = await insertTurn(f.db, sibling, {
    key: sessionKeys.dm(x.dm.id),
    kind: "interactive",
    origin: null,
  });
  await f.db
    .update(agentTurns)
    .set({ status: "completed", finishedAt: new Date() })
    .where(eq(agentTurns.id, siblingTurn.id));
  await f.db
    .insert(member)
    .values({ id: "alice-b", userId: "alice", organizationId: f.orgB, role: "member" });
  const otherActor = await ensureUserAgentActor(f.db, {
    userId: "alice",
    organizationId: f.orgB,
    userAgentId: x.agent.agentId,
  });
  const otherTurn = await insertTurn(
    f.db,
    {
      ...x.agent,
      actorId: otherActor.entityId,
      identity: { ...x.agent.identity, organizationId: f.orgB },
    },
    { key: sessionKeys.memory(x.agent.agentId), kind: "unattended", origin: null },
  );
  await f.db
    .update(agentTurns)
    .set({ status: "completed", finishedAt: new Date() })
    .where(eq(agentTurns.id, otherTurn.id));
  await x.alice.sendMessage(x.dm.id, "Reply here");
  const [main] = await x.claim();
  await host.start(main!.turn.id, { attempt: 1, droppedItemIds: [] });
  const caller = { ...x.agentIdentity, installationId: x.agent.identity.installationId };
  const project = await executeAgentTool(
    f.db,
    caller,
    "create_project",
    { requestId: crypto.randomUUID(), name: "Work log output" },
    { turnId: main!.turn.id, attempt: 1 },
  );
  if ("pending" in project.result) throw new Error("Project waits for approval");
  const reply = await executeAgentTool(
    f.db,
    caller,
    "reply",
    {
      requestId: crypto.randomUUID(),
      body: "Which direction?",
      ask: { question: "Which direction?" },
    },
    { turnId: main!.turn.id, attempt: 1 },
  );
  if ("pending" in reply.result) throw new Error("Reply waits for approval");
  await host.finish(main!.turn.id, {
    attempt: 1,
    status: "completed",
    outcome: "asked",
    error: null,
    attentionReason: null,
    interruption: null,
    consumedItemIds: [],
    stillQueuedItemIds: [],
    usage: null,
  });
  await x.alice.sendMessage(x.dm.id, "What did you do?");
  const [live] = await x.claim();
  await host.start(live!.turn.id, { attempt: 1, droppedItemIds: [] });
  const list = async (input: { limit?: number; since?: string; cursor?: string } = {}) => {
    const { result } = await executeAgentTool(f.db, caller, "list_my_work", input, {
      turnId: live!.turn.id,
      attempt: 1,
    });
    if ("pending" in result) throw new Error("Read waits for approval");
    return result.output;
  };
  const first = await list({ limit: 1 });
  expect(first.items).toEqual([
    expect.objectContaining({
      turnId: main!.turn.id,
      sessionKind: "dm",
      status: "completed",
      outcome: "asked",
      place: { conversationId: x.dm.id, threadId: null },
      outputs: expect.arrayContaining([
        expect.objectContaining({ kind: "message", id: reply.result.output.messageId }),
        expect.objectContaining({ kind: "request", id: reply.result.output.questionId }),
        expect.objectContaining({
          kind: "record",
          id: project.result.output.id,
          entityType: "project",
        }),
      ]),
    }),
  ]);
  expect(first.nextCursor).toBeString();
  const second = await list({ limit: 1, cursor: first.nextCursor! });
  expect(second.items).toEqual([
    expect.objectContaining({
      turnId: hiddenTurn.id,
      sessionKind: "thread",
      outcome: "replied",
      outputs: [],
    }),
  ]);
  expect(second.items[0]).not.toHaveProperty("place");
  expect(second.nextCursor).toBeNull();
  expect(
    (await list({ since: new Date(Date.now() - 30_000).toISOString() })).items.map(
      (item) => item.turnId,
    ),
  ).toEqual([main!.turn.id]);
  const history = JSON.stringify(await list());
  expect(history).not.toContain(siblingTurn.id);
  expect(history).not.toContain(otherTurn.id);
  expect(history).not.toContain(hidden.id);
});
