import { linkMetadataInput } from "@substrate/contracts/urls/input";

import { respond, v } from "../../shared/http";
import type { ScopeEnv, Scopes } from "../../shared/scope/scope";
import type { LinkMetadataService } from "./service";
import { Hono } from "hono";

export function createLinkMetadataRoutes(service: LinkMetadataService, scopes: Scopes) {
  return new Hono<ScopeEnv>().post(
    "/metadata",
    v("json", linkMetadataInput),
    scopes.workspace("json"),
    async (c) => respond(c, await service.metadata(c.var.scope, c.req.valid("json"))),
  );
}
