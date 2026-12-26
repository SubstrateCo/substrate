import {
  meetingCallInput,
  meetingRingCancelInput,
  meetingRingCreateInput,
  meetingRingRespondInput,
} from "@substrate/contracts/meetings";
import { workspaceInput } from "@substrate/contracts/workspace";

import type { Endpoints } from "../../shared/endpoint";
import { Hono } from "hono";

/** Clients measure a ring's remaining lifetime from the server clock, not their own. */
const withServerNow = <T extends object>(result: T) => ({
  ...result,
  serverNow: new Date().toISOString(),
});

export function createMeetingRingRoutes(ep: Endpoints) {
  return new Hono()
    .post(
      "/create",
      ...ep.workspaceWrite("json", meetingRingCreateInput, (s, input) =>
        s.repositories.meetingRings.create(input),
      ),
    )
    .get(
      "/inbox",
      ...ep.workspace("query", workspaceInput, (s) =>
        s.repositories.meetingRings.inbox().then(ep.publish).then(withServerNow),
      ),
    )
    .get(
      "/list",
      ...ep.workspace("query", meetingCallInput, (s, input) =>
        s.repositories.meetingRings.list(input).then(ep.publish).then(withServerNow),
      ),
    )
    .post(
      "/respond",
      ...ep.workspaceWrite("json", meetingRingRespondInput, (s, input) =>
        s.repositories.meetingRings.respond(input),
      ),
    )
    .post(
      "/cancel",
      ...ep.workspaceWrite("json", meetingRingCancelInput, (s, input) =>
        s.repositories.meetingRings.cancel(input),
      ),
    );
}
