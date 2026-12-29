import { AccessDeniedError, ConflictError } from "../../../errors";
import { agentWorkItems, entities } from "../../../schema";
import { ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { hostFixture } from "../../../testing/agent-work/host";
import { executeUserAgentTool } from "../../../testing/agent-work/tool-execution";
import { freshDatabase } from "../../../testing/database/database";
import { startTurn } from "../host/lifecycle/lifecycle";
import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";
import { inArray, sql } from "drizzle-orm";

type Action = { op: "approve" | "decline" | "retry" };
type State = { winner: "approve" | "decline" | null };

async function open() {
  const f = await freshDatabase();
  const { alice, dm, owner, agent, claim, run, identity, items } = await hostFixture(f);
  const records = f.forActor(f.alice).projects;
  const recordIds: string[] = [];
  for (const name of ["Old project", "Older project"]) {
    const { entityId } = await records.create({ name });
    await records.archive(entityId);
    recordIds.push(entityId);
  }
  const caller = { ...agent.identity, userAgentId: agent.agentId };
  await alice.sendMessage(dm.id, "Delete both archived projects.");
  const now = (await items())[0]!.availableAt;
  const [claimed] = await claim({}, now);
  const context = { turnId: claimed!.turn.id, attempt: 1 };
  await run((tx) =>
    startTurn(tx, identity, context.turnId, { attempt: 1, droppedItemIds: [] }, now),
  );
  const input = {
    requestId: "00000000-0000-4000-8000-000000000001",
    recordType: "project",
    recordIds,
  };
  const retry = async () => {
    const { result } = await executeUserAgentTool(f.db, caller, "delete_records", input, context);
    if (!("pending" in result)) throw new Error("Expected a proposal");
    return result.pending.requestId;
  };
  return { db: f.db, work: await ownerAgentWork(f.db, owner), id: await retry(), recordIds, retry };
}

type App = Awaited<ReturnType<typeof open>>;

async function observe({ db, work, id, recordIds }: App) {
  const [projects, wakes, attention] = await Promise.all([
    db
      .select({ deletedAt: entities.deletedAt })
      .from(entities)
      .where(inArray(entities.entityId, recordIds)),
    db
      .select({ source: agentWorkItems.source })
      .from(agentWorkItems)
      .where(sql`${agentWorkItems.sourceRef}->>'requestId' = ${id}`),
    work.listNeedsYou(),
  ]);
  return {
    deleted: projects.map((project) => project.deletedAt !== null),
    wakes: wakes.map((item) => item.source),
    pending: attention.requests.length,
  };
}

const approval = host<App, Action, string, Awaited<ReturnType<typeof observe>>>({
  open,
  observe,
  async act({ work, id, retry }, { op }) {
    try {
      if (op === "retry") return (await retry()) === id ? "same" : "duplicate";
      const decision = op === "approve" ? work.approveProposal(id) : work.declineProposal(id);
      return (await decision).result.outcome.status;
    } catch (error) {
      if (op === "retry" && error instanceof AccessDeniedError) return "denied";
      if (op !== "retry" && error instanceof ConflictError) return "conflict";
      throw error;
    }
  },
});

export default test<Action, State, { approval: typeof approval }>({
  id: "proposal-approval",
  hosts: { approval },
  maxSteps: 5,
  concurrency: 2,
  state: () => ({ winner: null }),
  choices: () => [
    choice<Action>({ op: "approve" }),
    choice<Action>({ op: "decline" }),
    choice<Action>({ op: "retry" }),
  ],
  act(w, action) {
    w.hosts.approval.send(action);
  },
  reply(w, sent, result) {
    if (sent.action.op === "retry") {
      // A replay rechecks access to the target, which approval deletes.
      expect(result, "retry-access").toEqual(w.state.winner === "approve" ? "denied" : "same");
      return;
    }
    if (result === "conflict") return;
    assert(!w.state.winner, "one-decision");
    expect(result, "decision-outcome").toEqual(
      sent.action.op === "approve" ? "executed" : "declined",
    );
    w.state.winner = sent.action.op;
  },
  check(w) {
    const approved = w.state.winner === "approve";
    expect(w.snapshots.approval, "decision-effects").toEqual({
      deleted: [approved, approved],
      wakes: approved ? ["approval_result"] : [],
      pending: w.state.winner ? 0 : 1,
    });
  },
});
