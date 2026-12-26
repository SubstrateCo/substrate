import { workParams } from "@substrate/contracts/agent-work";
import {
  hostFinishInput,
  hostProgressInput,
  hostQuotaInput,
  hostReceiptInput,
  hostReconcileInput,
  hostRecoverInput,
  hostRetryLaterInput,
  hostStartInput,
  hostSubmitItemInput,
  hostSubmitReflectInput,
} from "@substrate/contracts/agent-work/control";

import type { Endpoints } from "../../shared/endpoint";
import type { AgentWorkService } from "./service";
import { Hono } from "hono";

function body<T extends { organizationId: string; installationId: string }>(input: T) {
  const { organizationId: _, installationId: __, ...rest } = input;
  return rest;
}

export function createHostRoutes(service: AgentWorkService, ep: Endpoints) {
  return new Hono()
    .post("/host/quota", ...ep.device("json", hostQuotaInput, service.reportQuota))
    .post(
      "/host/reconcile",
      ...ep.deviceWrite("json", hostReconcileInput, (s, input) =>
        s.device.host.reconcile(body(input)),
      ),
    )
    .post(
      "/host/turns/:id/start",
      ...ep.deviceParamWrite(workParams, "json", hostStartInput, (s, { id }, input) =>
        s.device.host.start(id, body(input)),
      ),
    )
    .post(
      "/host/turns/:id/progress",
      ...ep.deviceParamWrite(workParams, "json", hostProgressInput, (s, { id }, input) =>
        s.device.host.progress(id, body(input)),
      ),
    )
    .post(
      "/host/turns/:id/finish",
      ...ep.deviceParamWrite(workParams, "json", hostFinishInput, (s, { id }, input) =>
        s.device.host.finish(id, body(input)),
      ),
    )
    .post(
      "/host/turns/:id/retry-later",
      ...ep.deviceParamWrite(workParams, "json", hostRetryLaterInput, (s, { id }, input) =>
        s.device.host.retryLater(id, body(input)),
      ),
    )
    .post(
      "/host/turns/:id/recover",
      ...ep.deviceParamWrite(workParams, "json", hostRecoverInput, (s, { id }, input) =>
        s.device.host.recover(id, body(input)),
      ),
    )
    .post(
      "/host/receipts",
      ...ep.deviceWrite("json", hostReceiptInput, (s, input) => s.device.host.receipt(body(input))),
    )
    .post(
      "/host/reflect",
      ...ep.deviceWrite("json", hostSubmitReflectInput, (s, input) =>
        s.device.host.submitReflect(body(input)),
      ),
    )
    .post(
      "/host/items",
      ...ep.deviceWrite("json", hostSubmitItemInput, (s, input) =>
        s.device.host.submitEpoch({
          sessionId: input.sessionId,
          fromEpoch: input.fromEpoch,
          body: input.body,
        }),
      ),
    );
}
