import {
  meetingParticipantInput,
  partytracksAnswer,
  partytracksClose,
  partytracksConnection,
  partytracksQuality,
  partytracksSourceHeaders,
  partytracksTracks,
} from "@substrate/contracts/meetings";

import { v } from "../../shared/http";
import type { ScopeEnv, Scopes } from "../../shared/scope/scope";
import { sdkResponse } from "./partytracks-http";
import type { MeetingService } from "./service";
import { Hono } from "hono";

export function createPartytracksRoutes(meetings: MeetingService, scopes: Scopes) {
  const service = meetings.partytracks;
  return new Hono<ScopeEnv>()
    .post(
      "/sessions/new",
      v("query", meetingParticipantInput),
      scopes.workspace("query"),
      async (c) => sdkResponse(c, await service.session(c.var.scope, c.req.valid("query"))),
    )
    .post(
      "/sessions/:sessionId/tracks/new",
      v("query", meetingParticipantInput),
      v("param", partytracksConnection),
      v("json", partytracksTracks),
      v("header", partytracksSourceHeaders),
      scopes.workspace("query"),
      async (c) => {
        return sdkResponse(
          c,
          await service.tracks(
            c.var.scope,
            c.req.valid("query"),
            c.req.valid("param").sessionId,
            c.req.valid("json"),
            c.req.valid("header")["x-substrate-media-sources"],
            c.req.valid("header")["x-substrate-media-announce"],
          ),
        );
      },
    )
    .put(
      "/sessions/:sessionId/renegotiate",
      v("query", meetingParticipantInput),
      v("param", partytracksConnection),
      v("json", partytracksAnswer),
      scopes.workspace("query"),
      async (c) =>
        sdkResponse(
          c,
          await service.answer(
            c.var.scope,
            c.req.valid("query"),
            c.req.valid("param").sessionId,
            c.req.valid("json"),
          ),
        ),
    )
    .delete(
      "/sessions/:sessionId",
      v("query", meetingParticipantInput),
      v("param", partytracksConnection),
      scopes.workspace("query"),
      async (c) =>
        sdkResponse(
          c,
          await service.discard(c.var.scope, c.req.valid("query"), c.req.valid("param").sessionId),
        ),
    )
    .put(
      "/sessions/:sessionId/tracks/close",
      v("query", meetingParticipantInput),
      v("param", partytracksConnection),
      v("json", partytracksClose),
      scopes.workspace("query"),
      async (c) =>
        sdkResponse(
          c,
          await service.close(
            c.var.scope,
            c.req.valid("query"),
            c.req.valid("param").sessionId,
            c.req.valid("json"),
          ),
        ),
    )
    .put(
      "/sessions/:sessionId/tracks/update",
      v("query", meetingParticipantInput),
      v("param", partytracksConnection),
      v("json", partytracksQuality),
      scopes.workspace("query"),
      async (c) =>
        sdkResponse(
          c,
          await service.quality(
            c.var.scope,
            c.req.valid("query"),
            c.req.valid("param").sessionId,
            c.req.valid("json"),
          ),
        ),
    );
}
