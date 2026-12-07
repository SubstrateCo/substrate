import {
  meetingParticipantInput,
  partytracksAnswer,
  partytracksClose,
  partytracksConnection,
  partytracksQuality,
  partytracksSourceHeaders,
  partytracksTracks,
} from "@substrate/contracts/meetings";
import { serviceErrorCodes, type ServiceResult } from "@substrate/contracts/result";

import { respond, v } from "../../shared/http";
import type { ScopeEnv, Scopes } from "../../shared/scope/scope";
import type { MeetingService } from "./service";
import { Hono, type Context } from "hono";
import { z } from "zod";

const serviceFailure = z.object({
  success: z.literal(false),
  error: z.object({ code: z.enum(serviceErrorCodes), message: z.string().max(512) }),
});

function sdkResponse<T>(c: Context, result: ServiceResult<T>) {
  // oxlint-disable-next-line architecture/layer-syntax -- PartyTracks requires its own wire shape, not the application result envelope.
  return result.success ? c.json(result.data) : respond(c, result);
}

export function createPartytracksRoutes(meetings: MeetingService, scopes: Scopes) {
  const service = meetings.partytracks;
  return new Hono<ScopeEnv>()
    .use("*", async (c, next) => {
      await next();
      if (c.res.status < 400) return;
      // The SDK reads errorCode rather than our application result envelope.
      const status = c.res.status;
      const failure = serviceFailure.safeParse(
        await c.res
          .clone()
          .json()
          .catch(() => null),
      );
      c.res = Response.json(
        {
          errorCode: failure.success ? failure.data.error.code : `HTTP_${status}`,
          errorDescription: failure.success
            ? failure.data.error.message
            : "Meeting media is unavailable. Reconnect to try again.",
        },
        { status },
      );
    })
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
