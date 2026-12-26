import {
  meetingCallInput,
  meetingHeartbeatInput,
  meetingParticipantInput,
  meetingTargetInput,
  meetingJoinInput,
  meetingExtendInput,
} from "@substrate/contracts/meetings";
import { workspaceInput } from "@substrate/contracts/workspace";

import type { Endpoints } from "../../shared/endpoint";
import { createPartytracksRoutes } from "./partytracks-routes";
import type { MeetingService } from "./service";
import { Hono } from "hono";

export function createMeetingRoutes(service: MeetingService, ep: Endpoints) {
  return new Hono()
    .route("/partytracks", createPartytracksRoutes(service, ep.scopes))
    .get("/summaries", ...ep.workspaceResult("query", workspaceInput, service.summaries))
    .get("/snapshot", ...ep.workspaceResult("query", meetingTargetInput, service.snapshot))
    .post("/join", ...ep.workspaceResult("json", meetingJoinInput, service.join))
    .post("/ice", ...ep.workspaceResult("json", meetingParticipantInput, service.ice))
    .post("/heartbeat", ...ep.workspaceResult("json", meetingHeartbeatInput, service.heartbeat))
    .post("/leave", ...ep.workspaceResult("json", meetingParticipantInput, service.leave))
    .post("/extend", ...ep.workspaceResult("json", meetingExtendInput, service.extend))
    .post("/end", ...ep.workspaceResult("json", meetingCallInput, service.end))
    .post("/remove", ...ep.workspaceResult("json", meetingParticipantInput, service.remove));
}
