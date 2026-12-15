import { updateApps } from "@substrate/contracts/apps";
import { invitationParams } from "@substrate/contracts/organizations/input";
import { manageResource } from "@substrate/contracts/organizations/resources";
import { workspaceInput } from "@substrate/contracts/workspace";

import { respond, v } from "../../shared/http";
import type { ScopeEnv, Scopes } from "../../shared/scope/scope";
import type { SettingsScope } from "../../shared/scope/types";
import type { OrganizationService } from "./service";
import { Hono } from "hono";

export function createOrganizationRoutes(service: OrganizationService, scopes: Scopes) {
  const settings = new Hono<ScopeEnv<SettingsScope>>().get(
    "/settings-access",
    scopes.settings(),
    async (c) => respond(c, await service.settingsAccess(c.var.scope)),
  );
  const workspace = new Hono<ScopeEnv>()
    .get("/feature-flags", v("query", workspaceInput), scopes.workspace("query"), async (c) =>
      respond(c, await service.featureFlags(c.var.scope)),
    )
    .get("/resources", v("query", workspaceInput), scopes.workspace("query"), async (c) =>
      respond(c, await service.resources(c.var.scope)),
    )
    .post("/resources", v("json", manageResource), scopes.workspace("json"), async (c) =>
      respond(c, await service.manageResource(c.var.scope, c.req.valid("json"))),
    )
    .get("/apps", v("query", workspaceInput), scopes.workspace("query"), async (c) =>
      respond(c, await service.apps(c.var.scope)),
    )
    .get("/host/apps", v("query", workspaceInput), scopes.member("query"), async (c) =>
      respond(c, await service.apps(c.var.scope)),
    )
    .patch("/apps", v("json", updateApps), scopes.workspace("json"), async (c) =>
      respond(c, await service.updateApps(c.var.scope, c.req.valid("json").enabledApps)),
    )
    .get("/current", v("query", workspaceInput), scopes.workspace("query"), async (c) =>
      respond(c, await service.current(c.var.scope)),
    )
    .get("/people", v("query", workspaceInput), scopes.workspace("query"), async (c) =>
      respond(c, await service.people(c.var.scope)),
    )
    .get(
      "/invitations/:invitationId/link",
      v("param", invitationParams),
      v("query", workspaceInput),
      scopes.workspace("query"),
      async (c) =>
        respond(c, await service.invitationLink(c.var.scope, c.req.valid("param").invitationId)),
    );
  return new Hono().route("/", settings).route("/", workspace);
}
