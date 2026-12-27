import type { HostTurn } from "@substrate/contracts/agent-work/control";

import type { RunRecord } from "./runner.ts";

export interface PendingHandoff {
  step: string;
  stepIndex: number;
}

export async function claimAfterHandoffs(
  turn: HostTurn | null,
  pending: Map<string, PendingHandoff>,
  record: Pick<RunRecord, "turns">,
  runTurn: (turn: HostTurn) => Promise<RunRecord["turns"][number]>,
  claim: (sessionId: string) => Promise<HostTurn | null>,
): Promise<HostTurn | null> {
  while (turn?.turn.handoff) {
    const sessionId = turn.session.id;
    const attribution = pending.get(sessionId);
    const handoff = await runTurn(turn);
    handoff.step = attribution?.step ?? "handoff";
    handoff.stepIndex = attribution?.stepIndex;
    record.turns.push(handoff);
    if (handoff.attention || handoff.status !== "completed")
      throw new Error(handoff.error ?? handoff.attention ?? handoff.status);
    pending.delete(sessionId);
    // The marker ran alone. Its demand is still pending in this same session.
    turn = await claim(sessionId);
  }
  return turn;
}
