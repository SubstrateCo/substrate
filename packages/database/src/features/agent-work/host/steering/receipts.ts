import type { HostCommandBody, HostReceiptInput } from "@substrate/contracts/agent-work/control";

import type { DatabaseExecutor } from "../../../../core/executor";
import type { ResolvedDeviceIdentity } from "../../../../core/session/device";
import { runWorkflow, step } from "../../workflow";
import { requireDeviceTurn } from "../held-turn";
import { receiveInlineEffect } from "../lifecycle/lifecycle";
import { reportSteerEffect } from "./steer";
import { Effect } from "effect";

const receiveInputEffect = Effect.fn("receiveInput")(function* (
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  input: HostCommandBody<HostReceiptInput>,
) {
  const { receipt } = input;
  if (receipt.kind === "approval") {
    const turn = yield* step(() => requireDeviceTurn(db, identity, input.turnId));
    if (turn.attempt === input.attempt) yield* receiveInlineEffect(db, turn, [receipt.id]);
  } else {
    yield* reportSteerEffect(db, identity, receipt.id, {
      turnId: input.turnId,
      attempt: input.attempt,
      result: receipt.result,
    });
  }
  return {};
});

export function receiveInput(...args: Parameters<typeof receiveInputEffect>) {
  return runWorkflow(receiveInputEffect(...args));
}
