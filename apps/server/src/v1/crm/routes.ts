import {
  crmBoard,
  crmDealList,
  crmRecord,
  crmReport,
  crmWrite,
  crmTimeline,
} from "@substrate/contracts/crm/input";
import { crmReportDeals } from "@substrate/contracts/crm/report-input";
import { workspaceInput } from "@substrate/contracts/workspace";

import { respond, v } from "../../shared/http";
import type { ScopeEnv, Scopes } from "../../shared/scope/scope";
import type { CrmService } from "./service";
import { Hono } from "hono";

export function createCrmRoutes(service: CrmService, scopes: Scopes) {
  return new Hono<ScopeEnv>()
    .get("/report-deals", v("query", crmReportDeals), scopes.workspace("query"), async (c) =>
      respond(c, await service.reportDeals(c.var.scope, c.req.valid("query"))),
    )
    .get("/timeline", v("query", crmTimeline), scopes.workspace("query"), async (c) =>
      respond(
        c,
        await service.timeline(c.var.scope, c.req.valid("query").entityId, c.req.valid("query")),
      ),
    )
    .get("/settings", v("query", workspaceInput), scopes.workspace("query"), async (c) =>
      respond(c, await service.settings(c.var.scope)),
    )
    .get("/follow-ups", v("query", crmRecord), scopes.workspace("query"), async (c) =>
      respond(c, await service.followUps(c.var.scope, c.req.valid("query").entityId)),
    )
    .get("/report", v("query", crmReport), scopes.workspace("query"), async (c) =>
      respond(
        c,
        await service.report(
          c.var.scope,
          c.req.valid("query").from,
          c.req.valid("query").to,
          c.req.valid("query"),
        ),
      ),
    )
    .get("/deals", v("query", crmDealList), scopes.workspace("query"), async (c) =>
      respond(c, await service.listDeals(c.var.scope, c.req.valid("query"))),
    )
    .get("/board", v("query", crmBoard), scopes.workspace("query"), async (c) =>
      respond(c, await service.boardDeals(c.var.scope, c.req.valid("query"))),
    )
    .get("/deal", v("query", crmRecord), scopes.workspace("query"), async (c) =>
      respond(c, await service.getDeal(c.var.scope, c.req.valid("query").entityId)),
    )
    .get("/pipeline", v("query", workspaceInput), scopes.workspace("query"), async (c) =>
      respond(c, await service.pipeline(c.var.scope)),
    )
    .get("/owned-deals", v("query", workspaceInput), scopes.workspace("query"), async (c) =>
      respond(c, await service.ownedDeals(c.var.scope)),
    )
    .post("/mutations", v("json", crmWrite), scopes.workspace("json"), async (c) =>
      respond(c, await service.mutate(c.var.scope, c.req.valid("json"))),
    );
}
