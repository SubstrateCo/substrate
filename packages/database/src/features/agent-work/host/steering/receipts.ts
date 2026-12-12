import type { HostCommandBody, HostReceiptInput } from "@substrate/contracts/agent-work/control";

import type { DatabaseExecutor } from "../../../../core/executor";
import type { ResolvedDeviceIdentity } from "../../../../core/session/device";
import { requireDeviceTurn } from "../held-turn";
import { receiveInline } from "../lifecycle/lifecycle";
import { reportSteer } from "./steer";

export async function receiveInput(
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  input: HostCommandBody<HostReceiptInput>,
) {
  const { receipt } = input;
  if (receipt.kind === "approval") {
    const turn = await requireDeviceTurn(db, identity, input.turnId);
    if (turn.attempt === input.attempt) await receiveInline(db, turn, [receipt.id]);
  } else {
    await reportSteer(db, identity, receipt.id, {
      turnId: input.turnId,
      attempt: input.attempt,
      result: receipt.result,
    });
  }
  return {};
}
