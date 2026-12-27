import { updateApps } from "@substrate/contracts/apps";
import { invitationParams } from "@substrate/contracts/organizations/input";
import { manageResource } from "@substrate/contracts/organizations/resources";
import { workspaceInput } from "@substrate/contracts/workspace";

import type { Endpoints } from "../../shared/endpoint";
import { respond, v } from "../../shared/http";
import { serviceResult } from "../../shared/service-result";
import type { OrganizationService } from "./service";
import { Hono } from "hono";

export function createOrganizationRoutes(service: OrganizationService, ep: Endpoints) {
  return new Hono()
    .get("/settings-access", ep.scopes.settings(), async (c) =>
      respond(c, await service.settingsAccess(c.var.scope)),
    )
    .get("/feature-flags", v("query", workspaceInput), ep.scopes.workspace("query"), async (c) =>
      respond(c, await service.featureFlags(c.var.scope)),
    )
    .get(
      "/resources",
      ...ep.workspace("query", workspaceInput, (s) => s.repositories.resources.list()),
    )
    .post(
      "/resources",
      ...ep.workspaceWrite("json", manageResource, (s, input) =>
        s.repositories.resources.manage(input),
      ),
    )
    .get(
      "/apps",
      ...ep.workspace("query", workspaceInput, (s) => s.repositories.organizations.apps()),
    )
    .get("/host/apps", v("query", workspaceInput), ep.scopes.machineMember("query"), async (c) =>
      respond(c, await serviceResult(() => c.var.scope.repositories.organizations.apps())),
    )
    .patch(
      "/apps",
      ...ep.workspaceWrite("json", updateApps, (s, input) =>
        s.repositories.organizations.updateApps(input.enabledApps),
      ),
    )
    .get("/current", ...ep.workspace("query", workspaceInput, service.current))
    .get(
      "/people",
      ...ep.workspace("query", workspaceInput, (s) => s.repositories.organizations.people()),
    )
    .get(
      "/invitations/:invitationId/link",
      ...ep.workspaceParam(invitationParams, "query", workspaceInput, (s, { invitationId }) =>
        service.invitationLink(s, invitationId),
      ),
    );
}
