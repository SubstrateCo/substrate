import { flagParams, flagWrite } from "@substrate/contracts/feature-flags";
import {
  operatorCompInput,
  operatorUncompInput,
  operatorLookupInput,
  operatorWorkspaceInput,
} from "@substrate/contracts/operator";

import { respond, v } from "../../shared/http";
import type { ScopeEnv, Scopes } from "../../shared/scope/scope";
import type { IdentityScope } from "../../shared/scope/types";
import type { OperatorService } from "./service";
import { Hono } from "hono";

export function createOperatorRoutes(service: OperatorService, scopes: Scopes) {
  return new Hono<ScopeEnv<IdentityScope>>()
    .use("*", scopes.operator())
    .get("/feature-flags", async (c) => respond(c, await service.flags.list(c.var.scope)))
    .get("/feature-flags/:key", v("param", flagParams), async (c) =>
      respond(c, await service.flags.detail(c.var.scope, c.req.valid("param").key)),
    )
    .post("/feature-flags/:key", v("param", flagParams), v("json", flagWrite), async (c) =>
      respond(
        c,
        await service.flags.write(c.var.scope, c.req.valid("param").key, c.req.valid("json")),
      ),
    )
    .get(
      "/organizations/:organizationId/feature-flags",
      v("param", operatorWorkspaceInput),
      async (c) =>
        respond(
          c,
          await service.flags.organization(c.var.scope, c.req.valid("param").organizationId),
        ),
    )
    .get("/me", async (c) => respond(c, await service.me(c.var.scope)))
    .get("/organizations", v("query", operatorLookupInput), async (c) =>
      respond(c, await service.lookup(c.var.scope, c.req.valid("query").query)),
    )
    .get("/organizations/:organizationId", v("param", operatorWorkspaceInput), async (c) =>
      respond(c, await service.detail(c.var.scope, c.req.valid("param").organizationId)),
    )
    .post(
      "/organizations/:organizationId/comp",
      v("param", operatorWorkspaceInput),
      v("json", operatorCompInput),
      async (c) =>
        respond(
          c,
          await service.change(c.var.scope, c.req.valid("param").organizationId, {
            ...c.req.valid("json"),
            action: "comp",
          }),
        ),
    )
    .post(
      "/organizations/:organizationId/uncomp",
      v("param", operatorWorkspaceInput),
      v("json", operatorUncompInput),
      async (c) =>
        respond(
          c,
          await service.change(c.var.scope, c.req.valid("param").organizationId, {
            ...c.req.valid("json"),
            action: "uncomp",
            until: null,
          }),
        ),
    );
}
