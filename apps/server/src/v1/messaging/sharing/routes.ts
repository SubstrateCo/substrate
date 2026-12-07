import { conversationTargetInput } from "@substrate/contracts/messaging/input";
import {
  sharingAcceptInput,
  sharingInvitationInput,
  sharingRemoveInput,
  sharingOrganizationInput,
} from "@substrate/contracts/messaging/sharing";
import { workspaceInput } from "@substrate/contracts/workspace";

import { respond, v } from "../../../shared/http";
import type { ScopeEnv, Scopes } from "../../../shared/scope/scope";
import type { UserScope } from "../../../shared/scope/types";
import type { SharingService } from "./service";
import { Hono } from "hono";

export function createSharingRoutes(service: SharingService, scopes: Scopes) {
  const user = new Hono<ScopeEnv<UserScope>>()
    .get("/invitation", v("query", sharingInvitationInput), scopes.user(), async (c) =>
      respond(c, await service.getInvitation(c.var.scope, c.req.valid("query"))),
    )
    .post("/accept", v("json", sharingAcceptInput), scopes.user(), async (c) =>
      respond(c, await service.acceptInvitation(c.var.scope, c.req.valid("json"))),
    )
    .post("/decline", v("json", sharingInvitationInput), scopes.user(), async (c) =>
      respond(c, await service.declineInvitation(c.var.scope, c.req.valid("json"))),
    );
  const workspace = new Hono<ScopeEnv>()
    .post(
      "/organization",
      v("json", sharingOrganizationInput),
      scopes.workspace("json"),
      async (c) => respond(c, await service.shareOrganization(c.var.scope, c.req.valid("json"))),
    )
    .post("/disconnect", v("json", sharingOrganizationInput), scopes.workspace("json"), async (c) =>
      respond(c, await service.disconnect(c.var.scope, c.req.valid("json"))),
    )
    .post("/remove", v("json", sharingRemoveInput), scopes.workspace("json"), async (c) =>
      respond(c, await service.remove(c.var.scope, c.req.valid("json"))),
    )
    .get("/details", v("query", conversationTargetInput), scopes.workspace("query"), async (c) =>
      respond(c, await service.list(c.var.scope, c.req.valid("query"))),
    )
    .get("/conversations", v("query", workspaceInput), scopes.workspace("query"), async (c) =>
      respond(c, await service.conversations(c.var.scope, c.req.valid("query"))),
    );
  return new Hono().route("/", user).route("/", workspace);
}
