import type { McpInput } from "@substrate/contracts/agent-tools/tools";

import { hostWork, ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { hostFixture } from "../../../testing/agent-work/host";
import { executeAgentTool } from "../../../testing/agent-work/tool-execution";
import { setupDatabase } from "../../../testing/database/database";
import { expect, test } from "bun:test";

const f = setupDatabase();

async function dmFixture() {
  const x = await hostFixture(f);
  const host = await hostWork(f.db, x.agent.identity);
  /** Claims the next turn and replies in it without a target. Returns the reply's place. */
  const replyInNextTurn = async (ask = false) => {
    const [claimed] = await x.claim();
    await host.start(claimed!.turn.id, { attempt: 1, droppedItemIds: [] });
    const input: McpInput<"reply"> = { requestId: crypto.randomUUID(), body: "Answer" };
    if (ask)
      input.ask = { question: "Which option?", options: [], multiSelect: false, allowCustom: true };
    const sent = await executeAgentTool(
      f.db,
      { ...x.agentIdentity, installationId: x.agent.identity.installationId },
      "reply",
      input,
      { turnId: claimed!.turn.id, attempt: 1 },
    );
    await host.finish(claimed!.turn.id, {
      attempt: 1,
      status: "completed",
      outcome: ask ? "asked" : "replied",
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
  const agentPost = await x.alice.sendMessage(x.dm.id, "Hello");
  return { ...x, replyInNextTurn, agentPost };
}

test("an owner question in a DM thread is answered in that thread, follow-ups too", async () => {
  const x = await dmFixture();
  await x.alice.sendMessage(x.dm.id, "Why?", x.agentPost.id);
  expect(await x.replyInNextTurn()).toEqual({ conversationId: x.dm.id, threadId: x.agentPost.id });
  await x.alice.sendMessage(x.dm.id, "And then?", x.agentPost.id);
  expect(await x.replyInNextTurn()).toEqual({ conversationId: x.dm.id, threadId: x.agentPost.id });
});

test("a DM turn answers under the latest owner message, never at the top level", async () => {
  const x = await dmFixture();
  const topic = await x.alice.sendMessage(x.dm.id, "Next topic");
  expect(await x.replyInNextTurn()).toEqual({ conversationId: x.dm.id, threadId: topic.id });

  await x.alice.sendMessage(x.dm.id, "Why?", x.agentPost.id);
  const next = await x.alice.sendMessage(x.dm.id, "Also this");
  expect(await x.replyInNextTurn()).toEqual({ conversationId: x.dm.id, threadId: next.id });
});

test("an answer to an agent question keeps the reply in the question's DM thread", async () => {
  const x = await dmFixture();
  const root = await x.alice.sendMessage(x.dm.id, "Help me choose");
  expect(await x.replyInNextTurn(true)).toEqual({ conversationId: x.dm.id, threadId: root.id });
  const owner = await ownerAgentWork(f.db, x.owner);
  const [question] = (await owner.listNeedsYou()).requests;
  await owner.respondToRequest(question!.id, { type: "questions", answers: { answer: ["First"] } });
  expect(await x.replyInNextTurn()).toEqual({ conversationId: x.dm.id, threadId: root.id });
});
