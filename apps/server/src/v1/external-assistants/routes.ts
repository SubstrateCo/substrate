import {
  createExternalAssistantInput,
  externalAssistantIdInput,
  setExternalWebhookInput,
  updateExternalAssistantInput,
} from "@substrate/contracts/external-assistants";

import { respond, v } from "../../shared/http";
import type { ScopeEnv, Scopes } from "../../shared/scope/scope";
import type { ExternalAssistantService } from "./service";
import type { ExternalWebhookService } from "./webhook-service";
import { Hono } from "hono";

/** Owner settings. The workspace is always the session's active one; inputs cannot name another. */
export function createExternalAssistantRoutes(
  service: ExternalAssistantService,
  webhooks: ExternalWebhookService,
  scopes: Scopes,
) {
  return new Hono<ScopeEnv>()
    .post("/list", scopes.workspace(), async (c) => respond(c, await service.list(c.var.scope)))
    .post("/create", v("json", createExternalAssistantInput), scopes.workspace(), async (c) =>
      respond(c, await service.create(c.var.scope, c.req.valid("json"))),
    )
    .post("/update", v("json", updateExternalAssistantInput), scopes.workspace(), async (c) =>
      respond(c, await service.update(c.var.scope, c.req.valid("json"))),
    )
    .post("/delete", v("json", externalAssistantIdInput), scopes.workspace(), async (c) =>
      respond(c, await service.remove(c.var.scope, c.req.valid("json").id)),
    )
    .post("/key", v("json", externalAssistantIdInput), scopes.workspace(), async (c) => {
      // The app already sends no-store on every API response; the key must never be cached.
      c.header("Cache-Control", "no-store");
      return respond(c, await service.issueKey(c.var.scope, c.req.valid("json").id));
    })
    .post("/webhook", v("json", setExternalWebhookInput), scopes.workspace(), async (c) =>
      respond(c, await webhooks.set(c.var.scope, c.req.valid("json"))),
    )
    .post("/webhook/delete", v("json", externalAssistantIdInput), scopes.workspace(), async (c) =>
      respond(c, await webhooks.remove(c.var.scope, c.req.valid("json").id)),
    )
    .post("/webhook/test", v("json", externalAssistantIdInput), scopes.workspace(), async (c) =>
      respond(c, await webhooks.test(c.var.scope, c.req.valid("json").id)),
    );
}
