import type {
  HostFinishInput,
  HostProgressInput,
  HostReconcileInput,
  HostReceiptInput,
} from "@substrate/contracts/agent-work/control";

import { committedWrite } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import type { ResolvedDeviceIdentity } from "../../../core/session/device";
import { claimTurns, type ClaimOptions } from "./claims/claim";
import {
  finishHeldTurn,
  progressTurn,
  recoverHeldTurn,
  retryTurnLater,
  startTurn,
} from "./lifecycle/lifecycle";
import { receiveInput } from "./steering/receipts";
import { reconcileHost, syncTurns } from "./claims/reconcile";
import { steerTurn, type SteerInput } from "./steering/steer";
import { submitEpoch, submitReflect } from "./submit";

type HostInput<T> = Omit<T, "organizationId" | "installationId">;

export function createHostRepository(db: DatabaseExecutor, identity: ResolvedDeviceIdentity) {
  const write = <A extends unknown[], R>(
    work: (tx: DatabaseExecutor, identity: ResolvedDeviceIdentity, ...args: A) => Promise<R>,
  ) => {
    const committed = committedWrite(work);
    return (...args: A) => committed(db, identity, ...args);
  };
  return {
    reconcile: write((tx, scope, input: HostInput<HostReconcileInput>) =>
      reconcileHost(tx, scope, input),
    ),
    receipt: write((tx, scope, input: HostInput<HostReceiptInput>) =>
      receiveInput(tx, scope, input),
    ),
    claim: write((tx, scope, options: ClaimOptions) => claimTurns(tx, scope, options)),
    sync: () => syncTurns(db, identity),
    start: write(
      (tx, scope, turnId: string, input: { attempt: number; droppedItemIds: string[] }) =>
        startTurn(tx, scope, turnId, input),
    ),
    progress: write((tx, scope, turnId: string, input: HostInput<HostProgressInput>) =>
      progressTurn(tx, scope, turnId, input),
    ),
    finish: write((tx, scope, turnId: string, input: HostInput<HostFinishInput>) =>
      finishHeldTurn(tx, scope, turnId, input),
    ),
    retryLater: write((tx, scope, turnId: string, input: { attempt: number; delayMs: number }) =>
      retryTurnLater(tx, scope, turnId, input),
    ),
    recover: write(
      (
        tx,
        scope,
        turnId: string,
        input: { attempt: number; unfinishedTool: boolean; unfinishedToolReplayable?: boolean },
      ) => recoverHeldTurn(tx, scope, turnId, input),
    ),
    steer: write((tx, scope, turnId: string, input: SteerInput) =>
      steerTurn(tx, scope, turnId, input),
    ),
    submitReflect: write((tx, scope, input: { userAgentId: string; through: string }) =>
      submitReflect(tx, scope, input),
    ),
    submitEpoch: write((tx, scope, input: { sessionId: string; fromEpoch: number; body: string }) =>
      submitEpoch(tx, scope, input),
    ),
  };
}
