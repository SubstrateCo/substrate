import { workParams } from "@substrate/contracts/agent-work";
import {
  hostReconcileInput,
  hostFinishInput,
  hostProgressInput,
  hostRecoverInput,
  hostRetryLaterInput,
  hostStartInput,
  hostReceiptInput,
  hostSubmitItemInput,
  hostSubmitReflectInput,
  hostQuotaInput,
} from "@substrate/contracts/agent-work/control";

import { respond, v } from "../../shared/http";
import type { ScopeEnv, Scopes } from "../../shared/scope/scope";
import type { DeviceScope } from "../../shared/scope/types";
import type { HostService } from "./host-service";
import { Hono } from "hono";

export function createHostRoutes(host: HostService, scopes: Scopes) {
  return new Hono<ScopeEnv<DeviceScope>>()
    .post("/host/quota", v("json", hostQuotaInput), scopes.device("json"), async (c) =>
      respond(c, await host.quota(c.var.scope, c.req.valid("json"))),
    )
    .post("/host/reconcile", v("json", hostReconcileInput), scopes.device("json"), async (c) =>
      respond(c, await host.reconcile(c.var.scope, c.req.valid("json"))),
    )
    .post(
      "/host/turns/:id/start",
      v("param", workParams),
      v("json", hostStartInput),
      scopes.device("json"),
      async (c) =>
        respond(c, await host.start(c.var.scope, c.req.valid("param").id, c.req.valid("json"))),
    )
    .post(
      "/host/turns/:id/progress",
      v("param", workParams),
      v("json", hostProgressInput),
      scopes.device("json"),
      async (c) =>
        respond(c, await host.progress(c.var.scope, c.req.valid("param").id, c.req.valid("json"))),
    )
    .post(
      "/host/turns/:id/finish",
      v("param", workParams),
      v("json", hostFinishInput),
      scopes.device("json"),
      async (c) =>
        respond(c, await host.finish(c.var.scope, c.req.valid("param").id, c.req.valid("json"))),
    )
    .post(
      "/host/turns/:id/retry-later",
      v("param", workParams),
      v("json", hostRetryLaterInput),
      scopes.device("json"),
      async (c) =>
        respond(
          c,
          await host.retryLater(c.var.scope, c.req.valid("param").id, c.req.valid("json")),
        ),
    )
    .post(
      "/host/turns/:id/recover",
      v("param", workParams),
      v("json", hostRecoverInput),
      scopes.device("json"),
      async (c) =>
        respond(c, await host.recover(c.var.scope, c.req.valid("param").id, c.req.valid("json"))),
    )
    .post("/host/receipts", v("json", hostReceiptInput), scopes.device("json"), async (c) =>
      respond(c, await host.receipt(c.var.scope, c.req.valid("json"))),
    )
    .post("/host/reflect", v("json", hostSubmitReflectInput), scopes.device("json"), async (c) =>
      respond(c, await host.submitReflect(c.var.scope, c.req.valid("json"))),
    )
    .post("/host/items", v("json", hostSubmitItemInput), scopes.device("json"), async (c) =>
      respond(c, await host.submitItem(c.var.scope, c.req.valid("json"))),
    );
}
