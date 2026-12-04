import {
  hostReconcileInput,
  hostFinishInput,
  hostParams,
  hostProgressInput,
  hostRecoverInput,
  hostRetryLaterInput,
  hostStartInput,
  hostReceiptInput,
  hostSubmitItemInput,
  hostSubmitReflectInput,
} from "@substrate/contracts/agent-work/control";

import { respond, v } from "../../shared/http";
import type { ScopeEnv, Scopes } from "../../shared/scope/scope";
import type { DeviceScope } from "../../shared/scope/types";
import type { HostService } from "./host-service";
import { Hono } from "hono";

export function createHostRoutes(host: HostService, scopes: Scopes) {
  return new Hono<ScopeEnv<DeviceScope>>()
    .post("/host/reconcile", v("json", hostReconcileInput), scopes.device("json"), async (c) =>
      respond(c, await host.reconcile(c.var.scope, c.req.valid("json"))),
    )
    .post(
      "/host/turns/:id/start",
      v("param", hostParams),
      v("json", hostStartInput),
      scopes.device("json"),
      async (c) =>
        respond(c, await host.start(c.var.scope, c.req.valid("param").id, c.req.valid("json"))),
    )
    .post(
      "/host/turns/:id/progress",
      v("param", hostParams),
      v("json", hostProgressInput),
      scopes.device("json"),
      async (c) =>
        respond(c, await host.progress(c.var.scope, c.req.valid("param").id, c.req.valid("json"))),
    )
    .post(
      "/host/turns/:id/finish",
      v("param", hostParams),
      v("json", hostFinishInput),
      scopes.device("json"),
      async (c) =>
        respond(c, await host.finish(c.var.scope, c.req.valid("param").id, c.req.valid("json"))),
    )
    .post(
      "/host/turns/:id/retry-later",
      v("param", hostParams),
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
      v("param", hostParams),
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
