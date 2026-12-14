import {
  meetingCallInput,
  meetingHeartbeatInput,
  meetingParticipantInput,
  meetingTargetInput,
  meetingJoinInput,
  meetingExtendInput,
} from "@substrate/contracts/meetings";
import { workspaceInput } from "@substrate/contracts/workspace";

import { respond, v } from "../../shared/http";
import type { ScopeEnv, Scopes } from "../../shared/scope/scope";
import { createPartytracksRoutes } from "./partytracks-routes";
import type { MeetingService } from "./service";
import { Hono } from "hono";

export function createMeetingRoutes(service: MeetingService, scopes: Scopes) {
  return new Hono<ScopeEnv>()
    .route("/partytracks", createPartytracksRoutes(service, scopes))
    .get("/summaries", v("query", workspaceInput), scopes.workspace("query"), async (c) =>
      respond(c, await service.summaries(c.var.scope)),
    )
    .get("/snapshot", v("query", meetingTargetInput), scopes.workspace("query"), async (c) =>
      respond(c, await service.snapshot(c.var.scope, c.req.valid("query"))),
    )
    .post("/join", v("json", meetingJoinInput), scopes.workspace("json"), async (c) =>
      respond(c, await service.join(c.var.scope, c.req.valid("json"))),
    )
    .post("/ice", v("json", meetingParticipantInput), scopes.workspace("json"), async (c) =>
      respond(c, await service.ice(c.var.scope, c.req.valid("json"))),
    )
    .post("/heartbeat", v("json", meetingHeartbeatInput), scopes.workspace("json"), async (c) =>
      respond(c, await service.heartbeat(c.var.scope, c.req.valid("json"))),
    )
    .post("/leave", v("json", meetingParticipantInput), scopes.workspace("json"), async (c) =>
      respond(c, await service.leave(c.var.scope, c.req.valid("json"))),
    )
    .post("/extend", v("json", meetingExtendInput), scopes.workspace("json"), async (c) =>
      respond(c, await service.extend(c.var.scope, c.req.valid("json"))),
    )
    .post("/end", v("json", meetingCallInput), scopes.workspace("json"), async (c) =>
      respond(c, await service.end(c.var.scope, c.req.valid("json"))),
    )
    .post("/remove", v("json", meetingParticipantInput), scopes.workspace("json"), async (c) =>
      respond(c, await service.remove(c.var.scope, c.req.valid("json"))),
    );
}
