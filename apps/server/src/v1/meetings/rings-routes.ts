import {
  meetingRingCancelInput,
  meetingRingCreateInput,
  meetingCallInput,
  meetingRingRespondInput,
} from "@substrate/contracts/meetings";
import { workspaceInput } from "@substrate/contracts/workspace";

import { respond, v } from "../../shared/http";
import type { ScopeEnv, Scopes } from "../../shared/scope/scope";
import type { MeetingRingService } from "./rings-service";
import { Hono } from "hono";

export function createMeetingRingRoutes(service: MeetingRingService, scopes: Scopes) {
  return new Hono<ScopeEnv>()
    .post("/create", v("json", meetingRingCreateInput), scopes.workspace("json"), async (c) =>
      respond(c, await service.create(c.var.scope, c.req.valid("json"))),
    )
    .get("/inbox", v("query", workspaceInput), scopes.workspace("query"), async (c) =>
      respond(c, await service.inbox(c.var.scope, c.req.valid("query"))),
    )
    .get("/list", v("query", meetingCallInput), scopes.workspace("query"), async (c) =>
      respond(c, await service.list(c.var.scope, c.req.valid("query"))),
    )
    .post("/respond", v("json", meetingRingRespondInput), scopes.workspace("json"), async (c) =>
      respond(c, await service.respond(c.var.scope, c.req.valid("json"))),
    )
    .post("/cancel", v("json", meetingRingCancelInput), scopes.workspace("json"), async (c) =>
      respond(c, await service.cancel(c.var.scope, c.req.valid("json"))),
    );
}
