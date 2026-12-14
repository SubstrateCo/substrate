import {
  hostFinishResult,
  hostRetryLaterResult,
  hostReconcileInput,
  hostReconcileResult,
  hostReceiptResult,
  hostSubmitReflectInput,
  hostSubmitResult,
  hostTurnStatusResult,
  recoveryDecision,
  hostQuotaInput,
} from "@substrate/contracts/agent-work/control";

import type { HostApi, HostFinish, HostProgress } from "../ports.ts";
import type { ServerCall } from "./agent-work-server.ts";
import type { z } from "zod";

const created = hostSubmitResult.transform((result) => result.created);
const status = hostTurnStatusResult.transform((result) => result.status);
const retry = hostRetryLaterResult.transform((result) => result.result);
const receipt = hostReceiptResult.transform(() => undefined);

export function createHostApi(options: { call: ServerCall; installationId: string }): HostApi {
  const { call } = options;
  const device = (organizationId: string) => ({
    organizationId,
    installationId: options.installationId,
  });
  const turn = (turnId: string, action: string) =>
    `/agent-work/host/turns/${encodeURIComponent(turnId)}/${action}`;
  /** Finish and progress bodies hold optional fields, which the JSON type does not model. */
  const json = (organizationId: string, value: HostFinish | HostProgress) =>
    // SAFETY: both bodies are built from contract values that serialize as plain JSON.
    ({ ...device(organizationId), ...value }) as z.core.util.JSONType;

  return {
    quota(organizationId, input) {
      return call(
        "/agent-work/host/quota",
        hostQuotaInput.parse({ ...device(organizationId), ...input }),
        receipt,
      );
    },
    async submitReflect(organizationId, input) {
      const body = hostSubmitReflectInput.parse({ ...device(organizationId), ...input });
      return call("/agent-work/host/reflect", body, created);
    },
    reconcile(organizationId, input) {
      return call(
        "/agent-work/host/reconcile",
        hostReconcileInput.parse({ ...device(organizationId), ...input }),
        hostReconcileResult,
      );
    },
    start(organizationId, turnId, input) {
      return call(turn(turnId, "start"), { ...device(organizationId), ...input }, status);
    },
    progress(organizationId, turnId, input) {
      return call(turn(turnId, "progress"), json(organizationId, input), status);
    },
    finish: (organizationId, turnId, input) =>
      call(turn(turnId, "finish"), json(organizationId, input), hostFinishResult),
    retryLater(organizationId, turnId, input) {
      return call(turn(turnId, "retry-later"), { ...device(organizationId), ...input }, retry);
    },
    recover: (organizationId, turnId, input) =>
      call(turn(turnId, "recover"), { ...device(organizationId), ...input }, recoveryDecision),
    receipt(organizationId, input) {
      return call("/agent-work/host/receipts", { ...device(organizationId), ...input }, receipt);
    },
    submitEpoch(organizationId, input) {
      return call(
        "/agent-work/host/items",
        { ...device(organizationId), source: "epoch", ...input },
        created,
      );
    },
  };
}
