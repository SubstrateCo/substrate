import { defaultExecutionLimits } from "@substrate/contracts/agents";

import { createRepositories } from "../../../../repositories";
import {
  agentSessions,
  agentTurns,
  agentWorkItems,
  messagingMessages,
  userAgents,
} from "../../../../schema";
import { agentWorkFixture, hostWork } from "../../../../testing/agent-work/agent-work";
import { ownedAgent } from "../../../../testing/agent-work/agents";
import { hostFixture } from "../../../../testing/agent-work/host";
import { threadTurn } from "../../../../testing/agent-work/turns";
import { setupDatabase } from "../../../../testing/database/database";
import {
  externalAssistant,
  inboxOf,
  joinConversation,
} from "../../../external-assistants/inbox/test-support";
import { createMessagingService } from "../../../messaging/service";
import { reportSteer, steerTurn } from "../../host/steering/steer";
import { claimThreadReply } from "./decision";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

async function council(size = 2) {
  const x = await agentWorkFixture(f);
  const channel = await x.alice.createConversation({ kind: "channel", name: "Council" });
  const root = await x.alice.sendMessage(channel.id, "Draft");
  const messages = [];
  for (let i = 0; i < size; i++) {
    const agent = i === 0 ? x.agent : await ownedAgent(f, "alice", `Editor ${i}`);
    await x.alice.addAgent(channel.id, agent.agentId);
    const message = await createMessagingService(f.db, {
      ...x.agentIdentity,
      actorEntityId: agent.actorId,
    }).sendMessage(channel.id, "Ready", root.id);
    messages.push({ ...message, agentId: agent.agentId });
  }
  return {
    ...x,
    channel,
    root,
    target: messages[1]!,
    send: (body: string, target?: string) =>
      x.alice.sendMessage(channel.id, body, root.id, crypto.randomUUID(), [], target),
  };
}

test("a prior author does not steal an established owner exchange or require another mention", async () => {
  const x = await council();
  const engineer = await ownedAgent(f, "alice", "Substrate Engineer");
  await x.alice.addAgent(x.channel.id, engineer.agentId);
  const service = createMessagingService(f.db, {
    ...x.agentIdentity,
    actorEntityId: engineer.actorId,
  });
  await x.send(`@[agent:${engineer.actorId}] review this`);
  const extra = await x.send("Also include regression tests.");
  await service.sendMessage(x.channel.id, "Review complete", x.root.id);
  const implement = await x.send("ok in a new worktree implement minimal fixes");
  await service.sendMessage(x.channel.id, "PR #95 is ready", x.root.id);
  const follow = await x.send("can we just add it in this pr substrate?");
  for (const input of [extra, implement, follow])
    expect((await ownerMessages(input.id)).map((item) => item.userAgentId)).toEqual([
      engineer.agentId,
    ]);
  expect(await claimThreadReply(f.db)).toBeUndefined();
  await x.send("Research, find more examples");
  expect((await claimThreadReply(f.db))?.packet?.agents).toContain("Research");
});

test("acknowledgments do not wake the sole participating agent", async () => {
  const x = await council(1);
  await x.send(`@[agent:${x.agent.actorId}] investigate`);
  const reply = await x.send("Thanks!");
  expect(await messageWakes(reply.id)).toEqual([]);
  expect(await claimThreadReply(f.db)).toBeUndefined();
});

test("person mentions leave mixed addressing to inference instead of vetoing the agent", async () => {
  const x = await council(1);
  const input = await x.send(`@[person:${f.bob}] Research, assign this to me`);
  expect(await messageWakes(input.id)).toEqual([]);
  const claim = await claimThreadReply(f.db);
  expect(claim?.packet?.reply).toBe(input.body);
  expect(claim?.packet?.agents).toEqual(["Research"]);
  await claim!.complete(0);
  expect(await ownerMessages(input.id)).toMatchObject([{ userAgentId: x.agent.agentId }]);
});

test("a person-only request can stay quiet even with a sole participating agent", async () => {
  const x = await council(1);
  await x.send(`@[agent:${x.agent.actorId}] investigate`);
  const reply = await x.send(`@[person:${f.bob}] can you review this?`);
  expect(await messageWakes(reply.id)).toEqual([]);
  const claim = await claimThreadReply(f.db);
  expect(claim?.packet?.reply).toBe(reply.body);
  expect((await claim!.complete("none")).result).toBe("quiet");
  expect(await messageWakes(reply.id)).toEqual([]);
});

test("an unrelated unhomed agent does not block a named recipient or become its substitute", async () => {
  const x = await council();
  await f.db
    .update(userAgents)
    .set({ homeDeviceId: null })
    .where(eq(userAgents.id, x.agent.agentId));
  const input = await x.send("Editor 1, can you check this?");
  const claim = await claimThreadReply(f.db);
  expect(claim?.packet?.unavailable).toEqual([claim!.packet!.agents.indexOf("Research")]);
  await claim!.complete(claim!.packet!.agents.indexOf("Editor 1"));
  expect(await ownerMessages(input.id)).toMatchObject([
    { agentActorEntityId: x.target.authorActorEntityId },
  ]);
  const unavailable = await x.send("Research, can you review?");
  const next = await claimThreadReply(f.db);
  await next!.complete(next!.packet!.agents.indexOf("Research"));
  expect(await messageWakes(unavailable.id)).toEqual([]);
});

test("an explicit mention after an uncertain reply wakes only the named agent once", async () => {
  const x = await council();
  const input = await x.send("Can you do it?");
  const result = await (await claimThreadReply(f.db))!.complete(null);
  expect(result.result).toBe("quiet");
  expect(result.hints).toEqual([]);
  const mention = await x.send(`@[agent:${x.agent.actorId}]`);
  expect(await messageWakes(input.id)).toEqual([]);
  expect(await messageWakes(mention.id)).toMatchObject([{ userAgentId: x.agent.agentId }]);
});

test("a correction can withdraw a pending request before a decision returns", async () => {
  const x = await council();
  const input = await x.send("Can you edit it?");
  const claim = await claimThreadReply(f.db);
  const cancel = await x.send("Actually, don't.");
  expect((await claim!.complete(0)).result).toBe("stale");
  expect(await claimThreadReply(f.db)).toBeUndefined();
  expect(await messageWakes(input.id)).toEqual([]);
  expect(await messageWakes(cancel.id)).toEqual([]);
});

test("joint focus survives replies by both assignees and preserves the end of a long question", async () => {
  const x = await council();
  await x.send(`@[agent:${x.agent.actorId}] @[agent:${x.target.authorActorEntityId}] review`);
  for (const actorEntityId of [x.agent.actorId, x.target.authorActorEntityId])
    await createMessagingService(f.db, { ...x.agentIdentity, actorEntityId }).sendMessage(
      x.channel.id,
      `${"Report ".repeat(100)}Continue with PR 95?`,
      x.root.id,
    );
  const input = await x.send("Can both of you continue?");
  const claim = await claimThreadReply(f.db);
  expect(claim?.packet?.focused).toEqual([0, 1]);
  expect(claim?.packet?.context.at(-1)?.text).toEndWith("Continue with PR 95?");
  await claim!.complete(
    new Map([
      [0, "continue"],
      [1, "continue"],
    ]),
  );
  expect(await ownerMessages(input.id)).toHaveLength(2);
});

test("disabling proactive assistance drops only inferred replies and rechecks in-flight decisions", async () => {
  const x = await council();
  const first = await x.send("Revise");
  const decision = await claimThreadReply(f.db);
  const index = decision!.packet!.agents.indexOf("Research");
  await decision!.complete(index);
  expect(await messageWakes(first.id)).toMatchObject([
    { status: "pending", sourceRef: { reason: "inferred" } },
  ]);
  const direct = await x.send(`@[agent:${x.agent.actorId}] Help`);
  const next = await x.send("Shorter");
  const pending = await claimThreadReply(f.db);
  const { agents } = await createRepositories(f.db).forOwnerSession(x.owner);
  await agents.saveTriggers({ agentId: x.agent.agentId, proactiveEnabled: false });
  await pending!.complete(index);
  expect(await messageWakes(first.id)).toMatchObject([{ status: "dropped" }]);
  expect(await messageWakes(direct.id)).toMatchObject([{ status: "pending" }]);
  expect(await messageWakes(next.id)).toEqual([]);
});

test("a decision that ages out in flight stays quiet without another assessment", async () => {
  const x = await council();
  const reply = await x.send("Revise");
  const start = Date.now();
  const claim = await claimThreadReply(f.db, new Date(start + 295_000));
  expect(claim?.packet?.reply).toBe("Revise");
  const finished = new Date(start + 301_000);
  await claim!.complete(0, finished);
  expect(await messageWakes(reply.id)).toEqual([]);
  expect(await claimThreadReply(f.db, new Date(start + 330_000))).toBeUndefined();
});

test("quoted references do not override an explicit reply or suppress a decision", async () => {
  const x = await council();
  const quote = `> @[agent:${x.agent.actorId}] old request`;
  const direct = await x.send(`${quote}\nRevise`, x.target.id);
  expect((await messageWakes(direct.id)).map((item) => item.agentActorEntityId)).toEqual([
    x.target.authorActorEntityId,
  ]);
  const explicit = await x.send(`@[agent:${x.agent.actorId}] Revise`, x.target.id);
  expect((await messageWakes(explicit.id)).map((item) => item.userAgentId)).toEqual([
    x.agent.agentId,
  ]);
  expect(await claimThreadReply(f.db)).toBeUndefined();
  const ambiguous = await x.send(`${quote}\nRevise`);
  expect(await messageWakes(ambiguous.id)).toEqual([]);
  const claim = await claimThreadReply(f.db);
  expect(claim?.packet?.agents).toHaveLength(2);
  expect(claim?.packet?.reply).toBe("Revise");
});

test("named members can be addressed before speaking without waking unrelated members", async () => {
  const x = await agentWorkFixture(f);
  const channel = await x.alice.createConversation({ kind: "channel", name: "Research team" });
  const editor = await ownedAgent(f, "alice", "Editor");
  for (const agent of [x.agent, editor]) await x.alice.addAgent(channel.id, agent.agentId);
  const root = await x.alice.sendMessage(channel.id, "Hey Research, find the candidates");
  const first = await claimThreadReply(f.db);
  expect(first?.packet?.agents).toEqual(["Research"]);
  await first!.complete(0);
  expect(await ownerMessages(root.id)).toMatchObject([{ userAgentId: x.agent.agentId }]);
  await x.alice.sendMessage(channel.id, "Editorial note", root.id);
  expect(await claimThreadReply(f.db)).toBeUndefined();
  await x.alice.sendMessage(channel.id, "Editor, please review", root.id);
  expect((await claimThreadReply(f.db))?.packet?.agents).toEqual(["Editor"]);
});

test("an agent's reply enables owner follow-ups only in that thread without joining the channel", async () => {
  const x = await agentWorkFixture(f);
  const channel = await x.alice.createConversation({ kind: "channel", name: "Research team" });
  const root = await x.alice.sendMessage(channel.id, "Research topic");
  await createMessagingService(f.db, x.agentIdentity).sendMessage(channel.id, "Findings", root.id);
  const followUp = await x.alice.sendMessage(channel.id, "Research, find more examples", root.id);
  expect((await ownerMessages(followUp.id)).map((item) => item.userAgentId)).toEqual([
    x.agent.agentId,
  ]);
  const mention = await x.alice.sendMessage(
    channel.id,
    `@[agent:${x.agent.actorId}] Include sources`,
    root.id,
  );
  expect((await ownerMessages(mention.id)).map((item) => item.userAgentId)).toEqual([
    x.agent.agentId,
  ]);
  const unrelated = await x.alice.sendMessage(channel.id, "Research, a different topic");
  expect(await messageWakes(unrelated.id)).toEqual([]);
  const otherRoot = await x.alice.sendMessage(channel.id, "Another thread");
  const otherReply = await x.alice.sendMessage(
    channel.id,
    "Research, find examples here too",
    otherRoot.id,
  );
  expect(await messageWakes(otherReply.id)).toEqual([]);
});

test("a colleague can address a thread author who is not a channel member", async () => {
  const x = await agentWorkFixture(f, "Jarvis");
  const channel = await x.alice.createConversation({ kind: "channel", name: "Competitors" });
  const root = await x.bob.sendMessage(channel.id, "Research topic");
  await createMessagingService(f.db, x.agentIdentity).sendMessage(channel.id, "Summary", root.id);
  const followUp = await x.bob.sendMessage(
    channel.id,
    "Jarvis, can you research and post in this thread?",
    root.id,
  );
  const decision = await claimThreadReply(f.db);
  expect(decision?.packet?.agents).toEqual(["Jarvis"]);
  await decision!.complete(0);
  expect(await messageWakes(followUp.id)).toMatchObject([
    { userAgentId: x.agent.agentId, source: "subscription_event" },
  ]);
});

for (const change of ["disable agent", "revoke owner access"] as const)
  test(`a thread author's pending follow-up is blocked after ${change}`, async () => {
    const x = await agentWorkFixture(f, "Jarvis");
    const channel = await x.bob.createConversation({
      kind: "channel",
      name: "Private research",
      private: true,
    });
    await x.bob.addMembers(channel.id, ["alice@example.com"]);
    const root = await x.bob.sendMessage(channel.id, "Research topic");
    await createMessagingService(f.db, x.agentIdentity).sendMessage(channel.id, "Summary", root.id);
    const followUp = await x.bob.sendMessage(channel.id, "Jarvis, research this", root.id);
    const decision = await claimThreadReply(f.db);
    expect(decision?.packet?.agents).toEqual(["Jarvis"]);
    if (change === "disable agent")
      await f.db
        .update(userAgents)
        .set({ enabled: false })
        .where(eq(userAgents.id, x.agent.agentId));
    else await x.bob.removeMember(channel.id, f.alice);
    await decision!.complete(0);
    expect(await messageWakes(followUp.id)).toEqual([]);
    const next = await x.bob.sendMessage(channel.id, "Jarvis, any results?", root.id);
    expect(await messageWakes(next.id)).toEqual([]);
    expect(await claimThreadReply(f.db)).toBeUndefined();
  });

test("a burst of fragments makes one decision and retains each source with one charge", async () => {
  const x = await council();
  const first = await x.send("Research, find the tasks");
  const last = await x.send("Only overdue ones");
  const claim = await claimThreadReply(f.db);
  expect(claim?.packet?.reply).toBe("Research, find the tasks\nOnly overdue ones");
  await claim!.complete(claim!.packet!.agents.indexOf("Research"), new Date(), {
    tokens: 10,
    elapsedMs: 30,
  });
  const items = [...(await ownerMessages(first.id)), ...(await ownerMessages(last.id))];
  expect(items.map((item) => item.userAgentId)).toEqual([x.agent.agentId, x.agent.agentId]);
  expect(
    items.filter(({ sourceRef }) => sourceRef.source === "owner_message" && sourceRef.overhead),
  ).toHaveLength(1);
  expect(await claimThreadReply(f.db)).toBeUndefined();
});

for (const size of [9, 10, 11])
  for (const outcome of ["admitted", "quiet", "oversized", "withdrawn"] as const)
    test(`${outcome} consumes all ${size} contiguous pending messages without consuming a separate request`, async () => {
      const x = await council();
      const separate = await x.send("Editor 1, review the brief");
      const messages = [
        await x.send(
          outcome === "oversized"
            ? `Research, review ${"a".repeat(1024)}`
            : "Research, find the tasks",
        ),
      ];
      for (let i = 1; i < size; i++) messages.push(await x.send(`And include task ${i}`));

      const base = Date.now() - 30_000;
      await f.db
        .update(messagingMessages)
        .set({ createdAt: new Date(base - 10_000) })
        .where(eq(messagingMessages.conversationId, x.channel.id));
      for (const [index, message] of [separate, ...messages].entries()) {
        const at = new Date(base + index * 1_500);
        await f.db
          .update(messagingMessages)
          .set({ createdAt: at, attentionDueAt: at })
          .where(eq(messagingMessages.id, message.id));
      }

      if (outcome === "withdrawn") await x.send("Actually, don't.");
      const separateClaim = await claimThreadReply(f.db);
      expect(separateClaim?.sourceIds).toEqual([separate.id]);
      await separateClaim!.complete(separateClaim!.packet!.agents.indexOf("Editor 1"));
      expect(await ownerMessages(separate.id)).toMatchObject([
        { agentActorEntityId: x.target.authorActorEntityId },
      ]);

      if (outcome !== "withdrawn") {
        const claim = await claimThreadReply(f.db);
        if (outcome === "oversized") expect(claim?.packet).toBeUndefined();
        else {
          expect(claim?.sourceIds).toEqual(messages.map((message) => message.id));
          expect(claim?.packet?.reply).toBe(messages.map((message) => message.body).join("\n"));
          if (outcome === "quiet")
            await f.db
              .update(userAgents)
              .set({ proactiveEnabled: false })
              .where(eq(userAgents.id, x.agent.agentId));
        }
        expect(
          (await claim!.complete(claim?.packet?.agents.indexOf("Research") ?? null)).result,
        ).toBe(outcome === "admitted" ? "admitted" : "quiet");
      }
      expect(await claimThreadReply(f.db)).toBeUndefined();
      for (const message of messages)
        expect((await ownerMessages(message.id)).map((item) => item.userAgentId)).toEqual(
          outcome === "admitted" ? [x.agent.agentId] : [],
        );
    });

test("two separately addressed requests from the same person keep their own recipients", async () => {
  const x = await council();
  const research = await x.send("Research, find the tasks");
  const edit = await x.send("Editor 1, review the brief");
  for (const [source, name] of [
    [research, "Research"],
    [edit, "Editor 1"],
  ] as const) {
    const claim = await claimThreadReply(f.db);
    expect(claim?.sourceIds).toEqual([source.id]);
    await claim!.complete(claim!.packet!.agents.indexOf(name));
  }
  expect(await ownerMessages(research.id)).toMatchObject([{ agentActorEntityId: x.agent.actorId }]);
  expect(await ownerMessages(edit.id)).toMatchObject([
    { agentActorEntityId: x.target.authorActorEntityId },
  ]);
});

test("a fragment arriving during inference supersedes the lease but keeps the original request", async () => {
  const x = await council();
  const first = await x.send("Research, list the tasks");
  const old = await claimThreadReply(f.db);
  const next = await x.send("Group them by assignee");
  expect((await old!.complete(0)).result).toBe("stale");
  expect(await ownerMessages(first.id)).toEqual([]);
  const current = await claimThreadReply(f.db);
  expect(current?.sourceIds).toEqual([first.id, next.id]);
  await current!.complete(current!.packet!.agents.indexOf("Research"));
  expect(await ownerMessages(first.id)).toHaveLength(1);
  expect(await ownerMessages(next.id)).toHaveLength(1);
});

test("a large thread counts authors outside the bounded evidence window", async () => {
  const x = await council(9);
  const reply = await x.send("Revise");
  expect(await messageWakes(reply.id)).toEqual([]);
  const decision = await claimThreadReply(f.db);
  expect(decision?.packet?.agents).toHaveLength(9);
  expect(decision?.packet?.context).toHaveLength(8);
  await decision!.complete(8);
  expect(await messageWakes(reply.id)).toHaveLength(1);
});

test("blocked participants stay quiet before scheduling and when eligibility changes before claim", async () => {
  const x = await council();
  await x.turn(threadTurn(x.channel.id, x.root.id));
  const pending = await x.send("Revise");
  expect(await messageWakes(pending.id)).toEqual([]);
  await f.db.update(userAgents).set({ enabled: false }).where(eq(userAgents.id, x.target.agentId));
  const claim = await claimThreadReply(f.db);
  expect(claim?.packet).toBeUndefined();
  await claim!.complete(null);
  expect(await messageWakes(pending.id)).toEqual([]);
  const blocked = await x.send("Revise again");
  expect(await claimThreadReply(f.db)).toBeUndefined();
  expect(await messageWakes(blocked.id)).toEqual([]);
});

test("only resolved decisions steer a live turn and each charges the goal once within budget", async () => {
  const x = await hostFixture(f);
  const editor = await x.sibling("Editor");
  const channel = await x.alice.createConversation({ kind: "channel", name: "Draft" });
  for (const agent of [x.agent, editor]) await x.alice.addAgent(channel.id, agent.agentId);
  const root = await x.alice.sendMessage(channel.id, `@[agent:${x.agent.actorId}] Draft`);
  for (const agent of [x.agent, editor])
    await createMessagingService(f.db, {
      ...x.agentIdentity,
      actorEntityId: agent.actorId,
    }).sendMessage(channel.id, "Ready", root.id);
  const [claimed] = await x.claim();
  const reply = await x.alice.sendMessage(channel.id, "Shorter", root.id);
  const decision = await claimThreadReply(f.db);
  expect(decision?.packet?.reply).toBe("Shorter");
  const host = await hostWork(f.db, x.agent.identity);
  await host.start(claimed!.turn.id, { attempt: 1, droppedItemIds: [] });
  expect(await messageWakes(reply.id)).toEqual([]);
  expect(await x.claim()).toEqual([]);
  await decision!.complete(null);
  const live = await x.alice.sendMessage(channel.id, "Shorter again", root.id);
  expect(await messageWakes(live.id)).toEqual([]);
  const next = await claimThreadReply(f.db);
  await next!.complete(next!.packet!.agents.indexOf("Editor"));
  expect((await messageWakes(live.id)).map((item) => item.userAgentId)).toEqual([editor.agentId]);
  const id = claimed!.turn.id;
  const steer = () =>
    x.run((tx) =>
      steerTurn(tx, x.identity, id, { attempt: 1, harnessCanSteer: true, awaitingRequestIds: [] }),
    );
  const followUp = await x.alice.sendMessage(channel.id, "Revise the title", root.id);
  const selection = await claimThreadReply(f.db);
  expect((await steer()).items).toEqual([]);
  await selection!.complete(selection!.packet!.agents.indexOf("Research"), new Date(), {
    tokens: 42,
    elapsedMs: 200,
  });
  const [item] = await messageWakes(followUp.id);
  expect((await steer()).items.map((entry) => entry.id)).toEqual([item!.id]);
  const budget = { goalStarts: 1, goalTokens: 42, goalElapsedMs: 200 };
  expect(await x.turnRow(id)).toMatchObject(budget);
  await x.run((tx) =>
    reportSteer(tx, x.identity, item!.id, { turnId: id, attempt: 1, result: "undelivered" }),
  );
  expect((await steer()).items.map((entry) => entry.id)).toEqual([item!.id]);
  expect(await x.turnRow(id)).toMatchObject(budget);
  await f.db
    .update(agentTurns)
    .set({ goalElapsedMs: defaultExecutionLimits.minutes * 60_000 - 1 })
    .where(eq(agentTurns.id, id));
  const last = await x.alice.sendMessage(channel.id, "The subtitle too?", root.id);
  const blocked = await claimThreadReply(f.db);
  await blocked!.complete(blocked!.packet!.agents.indexOf("Research"), new Date(), {
    tokens: 42,
    elapsedMs: 200,
  });
  expect(await steer()).toEqual({ items: [], waiting: true });
  expect(await messageWakes(last.id)).toMatchObject([
    { status: "pending", turnId: null, sourceRef: { overhead: { tokens: 42, elapsedMs: 200 } } },
  ]);
  expect((await x.turnRow(id)).goalElapsedMs).toBe(defaultExecutionLimits.minutes * 60_000 - 1);
});

test("two agent authors: one decision for the reply, no early work, no stale or duplicate delivery", async () => {
  const x = await agentWorkFixture(f);
  const second = await ownedAgent(f, "alice", "Editor");
  const channel = await x.alice.createConversation({ kind: "channel", name: "Draft" });
  const root = await x.alice.sendMessage(channel.id, "Draft");
  for (const agent of [x.agent, second]) {
    await x.alice.addAgent(channel.id, agent.agentId);
    await createMessagingService(f.db, {
      ...x.agentIdentity,
      actorEntityId: agent.actorId,
    }).sendMessage(channel.id, "Ready", root.id);
  }
  const reply = await x.alice.sendMessage(channel.id, "Edit it", root.id);
  expect(await messageWakes(reply.id)).toEqual([]);
  const claims = await Promise.all([claimThreadReply(f.db), claimThreadReply(f.db)]);
  expect(claims.filter(Boolean)).toHaveLength(1);
  const decision = claims.find(Boolean)!;
  expect(decision.analytics).toMatchObject({ userId: "alice", organizationId: f.orgA });
  await decision.complete(decision.packet!.agents.indexOf("Editor"), new Date(), {
    tokens: 42,
    elapsedMs: 200,
  });
  await decision.complete(0);
  expect(await messageWakes(reply.id)).toMatchObject([
    {
      userAgentId: second.agentId,
      sourceRef: { source: "owner_message", overhead: { tokens: 42, elapsedMs: 200 } },
    },
  ]);
  const moved = await x.alice.sendMessage(channel.id, "Edit the last line", root.id);
  const oldHome = await claimThreadReply(f.db);
  expect(oldHome?.packet?.reply).toBe("Edit the last line");
  expect(oldHome?.analytics.id).not.toBe(decision.analytics.id);
  await f.db
    .update(userAgents)
    .set({ homeDeviceId: null })
    .where(eq(userAgents.id, second.agentId));
  await oldHome!.complete(oldHome!.packet!.agents.indexOf("Editor"));
  expect(await messageWakes(moved.id)).toEqual([]);
  await f.db
    .update(userAgents)
    .set({ homeDeviceId: second.device.id })
    .where(eq(userAgents.id, second.agentId));
  const independent = await x.alice.sendMessage(channel.id, "Edit again", root.id);
  const pending = await claimThreadReply(f.db);
  expect(pending?.packet?.reply).toBe("Edit again");
  await x.bob.sendMessage(channel.id, "I can help", root.id);
  await pending!.complete(0);
  expect(await ownerMessages(independent.id)).toHaveLength(1);
});
const messageWakes = async (id: string) =>
  (await f.db.select().from(agentWorkItems)).filter(
    ({ sourceRef }) =>
      ("messageId" in sourceRef && sourceRef.messageId === id) ||
      ("messageIds" in sourceRef && sourceRef.messageIds.includes(id)),
  );
const ownerMessages = async (id: string) =>
  (await messageWakes(id)).filter((item) => item.source === "owner_message");

test("without agent authors only explicit mentions are owner messages", async () => {
  const x = await agentWorkFixture(f);
  const second = await ownedAgent(f, "alice", "Second");
  const observer = await ownedAgent(f, "alice", "Observer");
  const channel = await x.alice.createConversation({ kind: "channel", name: "Council" });
  for (const agent of [x.agent, second, observer])
    await x.alice.addAgent(channel.id, agent.agentId);
  const root = await x.alice.sendMessage(
    channel.id,
    `@[agent:${x.agent.actorId}] @[agent:${second.actorId}] Research`,
  );
  const followUp = await x.alice.sendMessage(channel.id, "What about funding?", root.id);
  expect(await ownerMessages(followUp.id)).toEqual([]);
  const targeted = await x.alice.sendMessage(
    channel.id,
    `@[agent:${second.actorId}] Investors only`,
    root.id,
  );
  expect((await messageWakes(targeted.id)).map((wake) => wake.userAgentId)).toEqual([
    second.agentId,
  ]);
  const anotherRoot = await x.alice.sendMessage(channel.id, "New topic");
  const unrelated = await x.alice.sendMessage(
    channel.id,
    "Do not activate the council",
    anotherRoot.id,
  );
  expect(await messageWakes(unrelated.id)).toEqual([]);
  const agentReply = await createMessagingService(f.db, x.agentIdentity).sendMessage(
    channel.id,
    `@[agent:${second.actorId}] My findings`,
    root.id,
  );
  expect(await ownerMessages(agentReply.id)).toEqual([]);
});

test("a sole agent receives one owner follow-up without a session or explicit mention", async () => {
  const x = await agentWorkFixture(f);
  const channel = await x.alice.createConversation({ kind: "channel", name: "Council" });
  await x.alice.addAgent(channel.id, x.agent.agentId);
  const root = await x.alice.sendMessage(channel.id, `@[agent:${x.agent.actorId}] Research`);
  await x.call(
    "reply",
    { requestId: crypto.randomUUID(), body: "Done" },
    threadTurn(channel.id, root.id),
  );
  await f.db.delete(agentSessions);
  const followUp = await x.alice.sendMessage(channel.id, "And investors?", root.id);
  expect((await messageWakes(followUp.id)).map((item) => item.userAgentId)).toEqual([
    x.agent.agentId,
  ]);
  await x.bob.sendMessage(channel.id, "I have a question", root.id);
  const shared = await x.alice.sendMessage(channel.id, "Go ahead", root.id);
  expect(await ownerMessages(shared.id)).toEqual([]);
});

test("a mixed mention routes directly to the owner's agent and waits for Jev across owners", async () => {
  const x = await agentWorkFixture(f);
  const channel = await x.alice.createConversation({ kind: "channel", name: "Council" });
  const other = await ownedAgent(f, "bob", "Security");
  await x.alice.addAgent(channel.id, x.agent.agentId);
  await x.bob.addAgent(channel.id, other.agentId);
  const message = await x.alice.sendMessage(
    channel.id,
    `@[agent:${x.agent.actorId}] @[agent:${other.actorId}] Review this`,
  );
  expect(await messageWakes(message.id)).toMatchObject([
    { source: "owner_message", userAgentId: x.agent.agentId },
  ]);
  const decision = await claimThreadReply(f.db);
  expect(decision?.candidateIds).toEqual([other.actorId]);
  expect(decision?.packet).toMatchObject({
    agents: ["Security"],
    owners: ["Bob"],
    relationships: ["colleague"],
    reply: "@other @agent_0 Review this",
  });
  await decision!.complete(0);
  expect(await messageWakes(message.id)).toContainEqual(
    expect.objectContaining({ source: "subscription_event", userAgentId: other.agentId }),
  );
});

test("an explicit owner mention reaches an external agent while Jev decides across owners", async () => {
  const x = await agentWorkFixture(f);
  const assistant = await externalAssistant(f);
  const other = await ownedAgent(f, "bob", "Security");
  const channel = await x.alice.createConversation({ kind: "channel", name: "Council" });
  await joinConversation(f, channel.id, assistant);
  await x.bob.addAgent(channel.id, other.agentId);
  const message = await x.alice.sendMessage(
    channel.id,
    `@[agent:${assistant.actorId}] @[agent:${other.actorId}] Review this`,
  );
  expect(await inboxOf(f, assistant.id)).toMatchObject([
    { reason: "mention", sourceRef: { messageId: message.id } },
  ]);
  expect(await messageWakes(message.id)).toEqual([]);
  const decision = await claimThreadReply(f.db);
  expect(decision?.candidateIds).toEqual([other.actorId]);
  await decision!.complete("none");
  expect(await inboxOf(f, assistant.id)).toHaveLength(1);
  expect(await messageWakes(message.id)).toEqual([]);
  expect(await f.db.select().from(agentTurns)).toEqual([]);
});

test("a colleague's request needs proactive assistance at selection and delivery", async () => {
  const x = await hostFixture(f);
  const channel = await x.alice.createConversation({ kind: "channel", name: "Council" });
  await x.alice.addAgent(channel.id, x.agent.agentId);
  const first = await x.bob.sendMessage(channel.id, "We need research on this market.");
  const decision = await claimThreadReply(f.db);
  expect(decision?.packet?.relationships).toEqual(["colleague"]);
  await decision!.complete(0);
  expect(await messageWakes(first.id)).toMatchObject([{ source: "subscription_event" }]);
  const second = await x.bob.sendMessage(
    channel.id,
    `@[agent:${x.agent.actorId}] Find examples`,
    first.id,
  );
  const pending = await claimThreadReply(f.db);
  await f.db
    .update(userAgents)
    .set({ proactiveEnabled: false })
    .where(eq(userAgents.id, x.agent.agentId));
  await pending!.complete(0);
  expect(await messageWakes(second.id)).toEqual([]);
  expect(await x.claim()).toEqual([]);
  const third = await x.bob.sendMessage(
    channel.id,
    `@[agent:${x.agent.actorId}] Check this`,
    first.id,
  );
  expect(await claimThreadReply(f.db)).toBeUndefined();
  expect(await messageWakes(third.id)).toEqual([]);
});

test("another person's mention or follow-up is never an owner message, even in a joined thread", async () => {
  const x = await agentWorkFixture(f);
  const channel = await x.alice.createConversation({ kind: "channel", name: "Council" });
  await x.alice.addAgent(channel.id, x.agent.agentId);
  const root = await x.alice.sendMessage(channel.id, `@[agent:${x.agent.actorId}] Research`);
  expect(await messageWakes(root.id)).toHaveLength(1);
  const mention = await x.bob.sendMessage(channel.id, `@[agent:${x.agent.actorId}] Hi`);
  await (await claimThreadReply(f.db))!.complete("none");
  const followUp = await x.bob.sendMessage(channel.id, "And investors?", root.id);
  await (await claimThreadReply(f.db))!.complete(null);
  expect(await messageWakes(mention.id)).toEqual([]);
  expect(await messageWakes(followUp.id)).toEqual([]);
});

test("an oversized fragment burst stays quiet instead of dispatching the head message alone", async () => {
  const x = await council();
  const first = await x.send(`Research, review ${"a".repeat(600)}`);
  await x.send(`Only ${"b".repeat(500)}`);
  const claim = await claimThreadReply(f.db);
  expect(claim?.packet).toBeUndefined();
  expect((await claim!.complete(null)).result).toBe("quiet");
  expect(await claimThreadReply(f.db)).toBeUndefined();
  expect(await messageWakes(first.id)).toEqual([]);
});

test("a quieted fragment decision clears earlier fragments instead of dispatching the head alone", async () => {
  const x = await council();
  const first = await x.send("Research, delete the old drafts");
  await x.send("Only the archived ones");
  const claim = await claimThreadReply(f.db);
  expect(claim?.sourceIds).toHaveLength(2);
  await f.db
    .update(userAgents)
    .set({ proactiveEnabled: false })
    .where(eq(userAgents.id, x.agent.agentId));
  expect((await claim!.complete(0)).result).toBe("quiet");
  await f.db
    .update(userAgents)
    .set({ proactiveEnabled: true })
    .where(eq(userAgents.id, x.agent.agentId));
  expect(await claimThreadReply(f.db)).toBeUndefined();
  expect(await messageWakes(first.id)).toEqual([]);
});

test("a chained three-message fragment burst coalesces into one decision instead of splitting the tail ahead of the head", async () => {
  const x = await council();
  const base = new Date();
  const first = await x.send("Research, find the tasks");
  const second = await x.send("Only overdue ones");
  const third = await x.send("And group them by assignee");
  const times = [
    [first.id, new Date(base.getTime())],
    [second.id, new Date(base.getTime() + 1_500)],
    [third.id, new Date(base.getTime() + 3_000)],
  ] as const;
  for (const [id, at] of times)
    await f.db
      .update(messagingMessages)
      .set({ createdAt: at, attentionDueAt: at })
      .where(eq(messagingMessages.id, id));
  const now = new Date(base.getTime() + 3_500);
  const claim = await claimThreadReply(f.db, now);
  expect(claim?.sourceIds).toEqual([first.id, second.id, third.id]);
  expect(claim?.packet?.reply).toBe(
    "Research, find the tasks\nOnly overdue ones\nAnd group them by assignee",
  );
  await claim!.complete(claim!.packet!.agents.indexOf("Research"), now);
  expect(await claimThreadReply(f.db, now)).toBeUndefined();
  for (const id of [first.id, second.id, third.id])
    expect((await ownerMessages(id)).map((item) => item.userAgentId)).toEqual([x.agent.agentId]);
});

test("withdrawing a chained three-message fragment burst clears the head message too", async () => {
  const x = await council();
  const base = new Date(Date.now() - 4_000);
  await f.db
    .update(messagingMessages)
    .set({ createdAt: new Date(base.getTime() - 10_000) })
    .where(eq(messagingMessages.conversationId, x.channel.id));
  const first = await x.send("Research, find the tasks");
  const second = await x.send("Only overdue ones");
  const third = await x.send("And group them by assignee");
  const times = [
    [first.id, new Date(base.getTime())],
    [second.id, new Date(base.getTime() + 1_500)],
    [third.id, new Date(base.getTime() + 3_000)],
  ] as const;
  for (const [id, at] of times)
    await f.db
      .update(messagingMessages)
      .set({ createdAt: at, attentionDueAt: at })
      .where(eq(messagingMessages.id, id));
  await x.send("Actually, don't.");
  expect(await claimThreadReply(f.db)).toBeUndefined();
});
