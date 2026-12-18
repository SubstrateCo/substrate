import { pairKey, readablePairs } from "../../../core/permissions/readable-pairs";
import { ownedAgent } from "../../../testing/agent-work/agents";
import { conversationSubscriptionFixture } from "../../../testing/agent-work/subscriptions";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries } from "../../../testing/queries";
import { conversationPairKey, visibleConversationPairs } from "./access";
import { expect, test } from "bun:test";

const f = setupDatabase();

test("fan-out checks only the requested agent-target pairs in one read per target kind", async () => {
  const x = await conversationSubscriptionFixture(f);
  const bob = await ownedAgent(f, "bob", "Other");
  const task = { actorEntityId: x.agent.actorId, entityId: x.task.entityId };
  const channel = { actorEntityId: bob.actorId, ownerUserId: "bob", conversationId: x.channel.id };
  const { db, queries } = recordQueries();
  expect(
    await readablePairs(db, f.orgA, [task, task, { ...task, actorEntityId: bob.actorId }]),
  ).toEqual(new Set([pairKey(task)]));
  expect(
    await visibleConversationPairs(db, f.orgA, [
      channel,
      { ...channel, conversationId: x.dm.id },
      { actorEntityId: x.agent.actorId, ownerUserId: "alice", conversationId: x.dm.id },
    ]),
  ).toEqual(new Set([conversationPairKey(channel), `${x.agent.actorId}:${x.dm.id}`]));
  expect(queries).toHaveLength(2);
});
