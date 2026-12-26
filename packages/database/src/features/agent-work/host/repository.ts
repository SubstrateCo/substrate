import type {
  HostCommandBody,
  HostReconcileInput,
  HostReconcileResult,
  HostQuotaInput,
} from "@substrate/contracts/agent-work/control";

import { commit, type Committed } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import type { ResolvedDeviceIdentity } from "../../../core/session/device";
import { claimTurns } from "./claims/claim";
import { probeHost, reconcileHost, syncTurns } from "./claims/reconcile";
import {
  finishHeldTurn,
  progressTurn,
  recoverHeldTurn,
  retryTurnLater,
  startTurn,
} from "./lifecycle/lifecycle";
import { removedMemoryScopes } from "./memory-scopes";
import { quotaScope } from "./quota";
import { receiveInput } from "./steering/receipts";
import { steerTurn } from "./steering/steer";
import { submitEpoch, submitReflect } from "./submit";

export function createHostRepository(db: DatabaseExecutor, identity: ResolvedDeviceIdentity) {
  const write =
    <A extends unknown[], R>(
      work: (tx: DatabaseExecutor, identity: ResolvedDeviceIdentity, ...args: A) => Promise<R>,
    ) =>
    (...args: A) =>
      commit(db, (tx) => work(tx, identity, ...args));
  const reconcile = write(reconcileHost);
  return {
    quotaScope: (input: HostCommandBody<HostQuotaInput>) => quotaScope(db, identity, input),
    /** A host that reports no turns usually has nothing to do: a read-only probe skips the write. */
    async reconcile(
      input: HostCommandBody<HostReconcileInput>,
    ): Promise<Committed<HostReconcileResult>> {
      const removed = input.memoryScopes?.length
        ? await removedMemoryScopes(db, identity, input.memoryScopes)
        : undefined;
      const withMemory = (value: Committed<HostReconcileResult>) => ({
        ...value,
        result: { ...value.result, ...(removed && { removedMemoryScopes: removed }) },
      });
      if (input.turns.length) return withMemory(await reconcile(input));
      const probed = await probeHost(db, identity);
      if (probed.work) return withMemory(await reconcile(input));
      return withMemory({
        result: { turns: [], inputs: [], nextAvailableAt: probed.nextAvailableAt },
        hints: [],
      });
    },
    receipt: write(receiveInput),
    claim: write(claimTurns),
    sync: () => syncTurns(db, identity),
    start: write(startTurn),
    progress: write(progressTurn),
    finish: write(finishHeldTurn),
    retryLater: write(retryTurnLater),
    recover: write(recoverHeldTurn),
    steer: write(steerTurn),
    submitReflect: write(submitReflect),
    submitEpoch: write(submitEpoch),
  };
}
