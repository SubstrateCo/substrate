import {
  externalAssistantIdInput,
  setExternalWebhookInput,
} from "@substrate/contracts/external-assistants";

import { respond, v } from "../../shared/http";
import type { ScopeEnv, Scopes } from "../../shared/scope/scope";
import type { ExternalAssistantService } from "./service";
import type { ExternalWebhookService } from "./webhook-service";
import { Hono } from "hono";

/**
 * Connection actions of the owner's assistants: keys and webhooks. The agents' routes list, create,
 * change and remove them. The workspace is always the session's active one.
 */
export function createExternalAssistantRoutes(
  service: ExternalAssistantService,
  webhooks: ExternalWebhookService,
  scopes: Scopes,
) {
  return new Hono<ScopeEnv>()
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
