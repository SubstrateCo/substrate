import { sessionKeys } from "@substrate/contracts/agent-work";
import type { RealtimeHint } from "@substrate/contracts/realtime";

import { commit } from "../../../core/effects";
import { hostFixture, soon } from "../../../testing/agent-work/host";
import { subscriptionFixture } from "../../../testing/agent-work/subscriptions";
import { executeAgentTool } from "../../../testing/agent-work/tool-execution";
import { threadTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { claimTurns } from "./claims/claim";
import { createHostRepository } from "./repository";
import { expect, test } from "bun:test";

const f = setupDatabase();

/** The scopes of the owner's agent-work hints. */
const scopes = (hints: RealtimeHint[]) =>
  hints.flatMap((hint) => (hint.domain === "agent-work" ? [hint.scope ?? null] : []));

const finished = {
  status: "completed" as const,
  outcome: null,
  error: null,
  attentionReason: null,
  interruption: null,
  consumedItemIds: [],
  stillQueuedItemIds: [],
  usage: null,
};

/**
 * Every server call site that hints a home host's own change, and its scope. `host` refreshes
 * turns and status only; `host-attention` also refreshes Needs you, routines and subscriptions.
 */
test("each host-caused change names whether it can change what needs the owner", async () => {
  const x = await hostFixture(f);
  const host = createHostRepository(f.db, x.identity);
  const claim = () => commit(f.db, (tx) => claimTurns(tx, x.identity, {}, soon()));

  // Claim, start, a state change: turns and status only.
  await x.alice.sendMessage(x.dm.id, "Start");
  const claimed = await claim();
  expect(scopes(claimed.hints)).toEqual(["host"]);
  const turn = claimed.result[0]!.turn;
  expect(scopes((await host.start(turn.id, { attempt: 1, droppedItemIds: [] })).hints)).toEqual([
    "host",
  ]);
  const waiting = await host.progress(turn.id, {
    attempt: 1,
    consumedItemIds: [],
    state: "waiting",
  });
  expect(scopes(waiting.hints)).toEqual(["host"]);
  // A turn's end can need the owner.
  expect(scopes((await host.finish(turn.id, { attempt: 1, ...finished })).hints)).toContain(
    "host-attention",
  );

  // Retry later puts the turn back in the queue: turns and status only.
  await x.alice.sendMessage(x.dm.id, "Again");
  const [again] = (await claim()).result;
  const retried = await host.retryLater(again!.turn.id, { attempt: 1, delayMs: 0 });
  expect(retried.result).toEqual({ result: "requeued" });
  expect(scopes(retried.hints)).toEqual(["host"]);

  // Recovery can end the turn as needing attention.
  const [recovering] = (await claim()).result;
  await host.start(recovering!.turn.id, { attempt: 1, droppedItemIds: [] });
  const recovered = await host.recover(recovering!.turn.id, { attempt: 1, unfinishedTool: false });
  expect(scopes(recovered.hints)).toEqual(["host-attention"]);

  // A routine run's start counts the run, which routine views show.
  const routine = await x.session({
    key: sessionKeys.routine(crypto.randomUUID()),
    kind: "routine",
  });
  await x.item(routine, {
    source: "routine",
    routineId: crypto.randomUUID(),
    revision: 1,
    scheduledAt: new Date().toISOString(),
  });
  const [run] = (await claim()).result;
  expect(
    scopes((await host.start(run!.turn.id, { attempt: 1, droppedItemIds: [] })).hints),
  ).toEqual(["host-attention"]);
});

// A proposed call needs the owner too: `committed.test.ts` checks its `host-attention` hint.
test("a reply needs the owner only when it asks", async () => {
  const x = await hostFixture(f);
  const root = await x.alice.sendMessage(x.dm.id, "Please help");
  const caller = { ...x.agentIdentity, installationId: x.agent.identity.installationId };
  const turn = await x.turn(threadTurn(x.dm.id, root.id));
  const reply = (input: { body: string; ask?: { question: string } }) =>
    executeAgentTool(f.db, caller, "reply", { requestId: crypto.randomUUID(), ...input }, turn);
  expect(scopes((await reply({ body: "Done" })).hints)).toEqual(["host"]);
  expect(scopes((await reply({ body: "Which?", ask: { question: "Which?" } })).hints)).toEqual([
    "host-attention",
  ]);
});

test("a subscription's firing changes its views", async () => {
  const x = await subscriptionFixture(f);
  await x.subscribe({ scope: "record", recordId: x.task.entityId, instructions: "" });
  await x.alice.tasks.update(x.task.entityId, { title: "Changed" });
  const later = new Date(Date.now() + 10 * 60_000);
  const claimed = await commit(f.db, (tx) => claimTurns(tx, x.identity, {}, later));
  expect(claimed.result).toHaveLength(1);
  expect(scopes(claimed.hints)).toEqual(["host-attention"]);
});
