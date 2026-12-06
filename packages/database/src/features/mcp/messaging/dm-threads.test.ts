import { hostWork } from "../../../testing/agent-work/agent-work";
import { hostFixture } from "../../../testing/agent-work/host";
import { setupDatabase } from "../../../testing/database/database";
import { createMessagingService } from "../../messaging/service";
import { executeAgentTool } from "../execution/execution";
import { expect, test } from "bun:test";

const f = setupDatabase();

async function dmFixture() {
  const x = await hostFixture(f);
  const host = await hostWork(f.db, x.agent.identity);
  /** Claims the next turn and replies in it without a target. Returns the reply's place. */
  const replyInNextTurn = async () => {
    const [claimed] = await x.claim();
    await host.start(claimed!.turn.id, { attempt: 1, droppedItemIds: [] });
    const sent = await executeAgentTool(
      f.db,
      { ...x.agentIdentity, installationId: x.agent.identity.installationId },
      "reply",
      { requestId: crypto.randomUUID(), body: "Answer" },
      { turnId: claimed!.turn.id, attempt: 1 },
    );
    await host.finish(claimed!.turn.id, {
      attempt: 1,
      status: "completed",
      outcome: "replied",
      error: null,
      attentionReason: null,
      interruption: null,
      consumedItemIds: claimed!.items.map((item) => item.id),
      stillQueuedItemIds: [],
      usage: null,
    });
    if (!("output" in sent.result)) throw new Error("The reply waited for approval.");
    const { conversationId, threadId } = sent.result.output;
    return { conversationId, threadId };
  };
  const agentPost = await createMessagingService(f.db, x.agentIdentity).sendMessage(
    x.dm.id,
    "Hello",
  );
  return { ...x, replyInNextTurn, agentPost };
}

test("an owner question in a DM thread is answered in that thread, follow-ups too", async () => {
  const x = await dmFixture();
  await x.alice.sendMessage(x.dm.id, "Why?", x.agentPost.id);
  expect(await x.replyInNextTurn()).toEqual({ conversationId: x.dm.id, threadId: x.agentPost.id });
  await x.alice.sendMessage(x.dm.id, "And then?", x.agentPost.id);
  expect(await x.replyInNextTurn()).toEqual({ conversationId: x.dm.id, threadId: x.agentPost.id });
});

test("a DM turn answers at the top level unless every owner message is in one thread", async () => {
  const x = await dmFixture();
  await x.alice.sendMessage(x.dm.id, "Next topic");
  expect(await x.replyInNextTurn()).toEqual({ conversationId: x.dm.id, threadId: null });

  await x.alice.sendMessage(x.dm.id, "Why?", x.agentPost.id);
  await x.alice.sendMessage(x.dm.id, "Also this");
  expect(await x.replyInNextTurn()).toEqual({ conversationId: x.dm.id, threadId: null });
});
