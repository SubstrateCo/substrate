import { interfaceCall } from "@substrate/contracts/interfaces/calls";
import { interfaceRequest, interfacesMutation } from "@substrate/contracts/interfaces/definition";
import { workspaceInput } from "@substrate/contracts/workspace";

import { respond, v } from "../../shared/http";
import type { ScopeEnv, Scopes } from "../../shared/scope/scope";
import type { InterfacesService } from "./service";
import { Hono } from "hono";

export function createInterfacesRoutes(service: InterfacesService, scopes: Scopes) {
  return new Hono<ScopeEnv>()
    .get("/", v("query", workspaceInput), scopes.workspace("query"), async (c) =>
      respond(c, await service.list(c.var.scope)),
    )
    .get("/interface", v("query", interfaceRequest), scopes.workspace("query"), async (c) =>
      respond(c, await service.get(c.var.scope, c.req.valid("query"))),
    )
    .get("/people", v("query", interfaceRequest), scopes.workspace("query"), async (c) =>
      respond(c, await service.people(c.var.scope, c.req.valid("query"))),
    )
    .post("/mutations", v("json", interfacesMutation), scopes.workspace("json"), async (c) =>
      respond(c, await service.mutate(c.var.scope, c.req.valid("json"))),
    )
    .post("/calls", v("json", interfaceCall), scopes.workspace("json"), async (c) =>
      respond(c, await service.call(c.var.scope, c.req.valid("json"))),
    );
}
