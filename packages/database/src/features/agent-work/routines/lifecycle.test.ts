import { sessionKeys } from "@substrate/contracts/agent-work";

import { agentRoutines, agentSessions, messagingMessages } from "../../../schema";
import { hostFixture } from "../../../testing/agent-work/host";
import { executeAgentTool } from "../../../testing/agent-work/tool-execution";
import { setupDatabase } from "../../../testing/database/database";
import { finishHeldTurn, recoverHeldTurn, startTurn } from "../host/lifecycle/lifecycle";
import { setWake } from "../queue/wakes";
import { createRoutine, deleteRoutine, requireRoutine, updateRoutine } from "./routines";
import { fireDueRoutines } from "./scheduler";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

for (const change of ["pause", "expire", "revise", "delete"] as const) {
  test(`routine ${change} preserves retries, timers and the original reply destination`, async () => {
    const x = await hostFixture(f);
    const routine = await x.run((tx) =>
      createRoutine(
        tx,
        x.owner,
        x.agent.agentId,
        {
          name: "Check",
          prompt: "Check progress.",
          cron: "* * * * *",
          timezone: "UTC",
          enabled: true,
          destination: null,
        },
        "owner",
      ),
    );
    const due = routine.nextFireAt!;
    await x.run((tx) => fireDueRoutines(tx, due));
    const [claim] = await x.claim({}, due);
    const id = claim!.turn.id;
    await x.run((tx) => startTurn(tx, x.identity, id, { attempt: 1, droppedItemIds: [] }, due));
    const [session] = await f.db
      .select()
      .from(agentSessions)
      .where(eq(agentSessions.id, claim!.session.id));
    const channel = await x.alice.createConversation({ kind: "channel", name: "Next reports" });
    await x.run(async (tx) => {
      const current = await requireRoutine(tx, x.owner, routine.id);
      if (change === "expire")
        await tx
          .update(agentRoutines)
          .set({ expiresAt: new Date(0) })
          .where(eq(agentRoutines.id, routine.id));
      else if (change === "delete") await deleteRoutine(tx, current);
      else
        await updateRoutine(
          tx,
          current,
          change === "pause"
            ? { enabled: false }
            : {
                prompt: "A different prompt",
                destination: { conversationId: channel.id, threadId: null },
              },
          "owner",
          due,
        );
    });
    const wake = await x.run((tx) =>
      setWake(
        tx,
        session!,
        id,
        {
          requestId: crypto.randomUUID(),
          at: new Date(+due + 120_000),
          note: "Check progress again.",
        },
        due,
      ),
    );
    await x.run((tx) =>
      recoverHeldTurn(tx, x.identity, id, { attempt: 1, unfinishedTool: false }, due),
    );
    expect(
      await x.run((tx) => startTurn(tx, x.identity, id, { attempt: 2, droppedItemIds: [] }, due)),
    ).toEqual({ status: "running" });
    await x.run((tx) =>
      finishHeldTurn(
        tx,
        x.identity,
        id,
        {
          attempt: 2,
          status: "completed",
          outcome: "silent",
          error: null,
          attentionReason: null,
          interruption: null,
          usage: null,
          consumedItemIds: [],
          stillQueuedItemIds: [],
        },
        due,
      ),
    );
    const followUpAt = new Date(+due + 120_000);
    const [continuation] = await x.claim({}, followUpAt);
    expect(continuation!.items.map((item) => item.id)).toEqual([wake.id]);
    expect(continuation!.session.key).toBe(sessionKeys.routine(routine.id, routine.revision));
    const context = { turnId: continuation!.turn.id, attempt: 1 };
    expect(
      await x.run((tx) =>
        startTurn(tx, x.identity, context.turnId, { attempt: 1, droppedItemIds: [] }, followUpAt),
      ),
    ).toEqual({ status: "running" });
    await executeAgentTool(
      f.db,
      { ...x.agentIdentity, installationId: x.agent.identity.installationId },
      "reply",
      { requestId: crypto.randomUUID(), body: "Original work finished." },
      context,
    );
    const [unchanged] = await f.db
      .select()
      .from(agentSessions)
      .where(eq(agentSessions.id, session!.id));
    expect(unchanged!.destinationConversationId).toBe(x.dm.id);
    expect(
      (
        await f.db
          .select()
          .from(messagingMessages)
          .where(eq(messagingMessages.originTurnId, context.turnId))
      ).map((message) => message.conversationId),
    ).toEqual([x.dm.id]);
    expect((await x.turnRow(context.turnId)).status).toBe("running");
  });
}
