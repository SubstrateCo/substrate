import {
  tableRequest,
  tableRowRequest,
  tablePeopleRequest,
  tablesMutation,
  tablesQuery,
} from "@substrate/contracts/tables/input";
import { workspaceInput } from "@substrate/contracts/workspace";

import { respond, v } from "../../shared/http";
import type { ScopeEnv, Scopes } from "../../shared/scope/scope";
import type { TablesService } from "./service";
import { Hono } from "hono";

export function createTablesRoutes(service: TablesService, scopes: Scopes) {
  return new Hono<ScopeEnv>()
    .get("/", v("query", workspaceInput), scopes.workspace("query"), async (c) =>
      respond(c, await service.list(c.var.scope)),
    )
    .get("/table", v("query", tableRequest), scopes.workspace("query"), async (c) =>
      respond(c, await service.get(c.var.scope, c.req.valid("query"))),
    )
    .get("/people", v("query", tablePeopleRequest), scopes.workspace("query"), async (c) =>
      respond(c, await service.people(c.var.scope, c.req.valid("query"))),
    )
    .get("/row", v("query", tableRowRequest), scopes.workspace("query"), async (c) =>
      respond(c, await service.row(c.var.scope, c.req.valid("query"))),
    )
    .post("/query", v("json", tablesQuery), scopes.workspace("json"), async (c) =>
      respond(c, await service.query(c.var.scope, c.req.valid("json"))),
    )
    .post("/mutations", v("json", tablesMutation), scopes.workspace("json"), async (c) =>
      respond(c, await service.mutate(c.var.scope, c.req.valid("json"))),
    );
}
