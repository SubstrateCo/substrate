import type { HostTurn } from "@substrate/contracts/agent-work/control";
import { createRepositories } from "@substrate/database";
import { agentWorkItems } from "@substrate/database/schema";

import {
  assertHandoffsConsumed,
  claimAfterHandoffs,
  handoffDmRoot,
  type PendingHandoff,
} from "./handoffs.ts";
import type { RunRecord } from "./runner.ts";
import { createEvalDatabase } from "./world/database.ts";
import { seedWorld } from "./world/world.ts";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

test("eval handoff routing: leases the marker before the follow-up in the original DM session", async () => {
  const database = await createEvalDatabase();
  try {
    const world = await seedWorld(database.db);
    const installationId = crypto.randomUUID();
    const owner = await createRepositories(database.db).forOwnerSession({
      userId: world.users.priya.userId,
      organizationId: world.organizationId,
      installationId,
    });
    await owner.devices.register({ installationId, name: "Eval test", platform: "linux" });
    const { result: agent } = await owner.agents.saveAgent({
      name: "Continuity",
      instructions: "",
      harness: "codex",
      model: "gpt-6.1-terra",
      enabled: true,
      disabledApps: [],
      substrateGuide: true,
      maxConcurrentTurns: 3,
    });
    const device = await createRepositories(database.db).forDeviceSession({
      userId: world.users.priya.userId,
      organizationId: world.organizationId,
      installationId,
    });
    const { result: dm } = await world.owner.messaging.createConversation({
      kind: "agent_dm",
      agentIds: [agent.id],
    });
    const { result: root } = await world.owner.messaging.sendMessage(dm.id, "Original request");
    const [original] = (await device.host.claim({})).result;
    expect(original).toBeDefined();

    async function finish(turn: HostTurn) {
      await device.host.start(turn.turn.id, { attempt: turn.turn.attempt, droppedItemIds: [] });
      await device.host.finish(turn.turn.id, {
        attempt: turn.turn.attempt,
        status: "completed",
        outcome: "silent",
        error: null,
        attentionReason: null,
        interruption: null,
        consumedItemIds: turn.items.map((item) => item.id),
        stillQueuedItemIds: [],
        usage: null,
      });
    }

    await finish(original!);
    const { result: submitted } = await device.host.submitEpoch({
      sessionId: original!.session.id,
      fromEpoch: 0,
      body: "Save the handoff.",
    });
    expect(submitted.created).toBe(true);
    const pending = new Map<string, PendingHandoff>([
      [original!.session.id, { step: "handoff", stepIndex: 1 }],
    ]);
    expect((await device.host.claim({})).result).toEqual([]);
    expect(() => assertHandoffsConsumed(pending)).toThrow("without consuming");

    // This is a scenario change between the marker and the follow-up, not model work.
    const projectId = world.projects.website!;
    await world.owner.projects.update(projectId, { description: "Changed before follow-up" });
    const threadId = handoffDmRoot(original!.session, dm.id);
    expect(threadId).toBe(root.id);
    const { result: followUp } = await world.owner.messaging.sendMessage(
      dm.id,
      "Follow up",
      threadId,
    );
    const [marker] = (await device.host.claim({})).result;
    expect(marker?.session.id).toBe(original!.session.id);
    expect(marker?.turn.handoff).toBe(true);
    expect(marker?.items.map((item) => item.sourceRef.source)).toEqual(["epoch"]);
    const record: Pick<RunRecord, "turns"> = { turns: [] };
    const demand = await claimAfterHandoffs(
      marker!,
      pending,
      record,
      async (turn) => {
        expect((await world.owner.projects.get(projectId)).description).toBe(
          "Changed before follow-up",
        );
        await finish(turn);
        return {
          envelope: "",
          status: "completed",
          ms: 0,
          calls: [],
          nativeItems: [],
          nativeFailed: [],
          permissionPrompts: [],
          text: "",
        };
      },
      async (sessionId) => {
        const [next] = (await device.host.claim({})).result;
        expect(next?.session.id).toBe(sessionId);
        return next ?? null;
      },
    );
    expect(demand?.session.id).toBe(original!.session.id);
    expect(demand?.turn.handoff).toBe(false);
    expect(demand?.items.map((item) => item.sourceRef)).toEqual([
      expect.objectContaining({
        source: "owner_message",
        messageId: followUp.id,
        threadId: root.id,
      }),
    ]);
    expect(record.turns).toMatchObject([{ step: "handoff", stepIndex: 1, status: "completed" }]);
    const [consumed] = await database.db
      .select({ status: agentWorkItems.status })
      .from(agentWorkItems)
      .where(eq(agentWorkItems.id, marker!.items[0]!.id));
    expect(consumed?.status).toBe("consumed");
    assertHandoffsConsumed(pending);
  } finally {
    await database.close();
  }
}, 60_000);

test("eval handoff routing: does not continue an unrelated conversation", () => {
  // SAFETY: only the session's kind and origin are read by the routing helper.
  const session = {
    kind: "dm",
    origin: { conversationId: "original", threadId: "root" },
  } as HostTurn["session"];
  expect(handoffDmRoot(session, "other")).toBeUndefined();
});
