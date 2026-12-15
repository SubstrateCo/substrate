import {
  pushSubscriptionInput,
  pushUnsubscribeInput,
  visiblePushInput,
} from "@substrate/contracts/notifications/push";

import { respond, v } from "../../shared/http";
import type { ScopeEnv, Scopes } from "../../shared/scope/scope";
import type { UserScope } from "../../shared/scope/types";
import type { PushService } from "./push-service";
import { Hono } from "hono";

export function createPushRoutes(service: PushService, scopes: Scopes) {
  return new Hono<ScopeEnv<UserScope>>()
    .get("/config", scopes.user(), async (c) => respond(c, await service.config()))
    .post("/visible", v("json", visiblePushInput), scopes.user(), async (c) =>
      respond(c, await service.visible(c.var.scope, c.req.valid("json").ids)),
    )
    .put("/subscription", v("json", pushSubscriptionInput), scopes.user(), async (c) =>
      respond(c, await service.subscribe(c.var.scope, c.req.valid("json"))),
    )
    .delete("/subscription", v("json", pushUnsubscribeInput), scopes.user(), async (c) =>
      respond(c, await service.unsubscribe(c.var.scope, c.req.valid("json").endpoint)),
    );
}
