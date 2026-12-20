import {
  addRecordAttachments,
  recordAttachmentParam,
  recordAttachmentRequest,
  taskAttachmentTarget,
  messageAttachmentRequest,
} from "@substrate/contracts/files/attachments";
import { startTranscription, finishTranscription } from "@substrate/contracts/files/transcription";
import { workspaceInput } from "@substrate/contracts/workspace";

import { respond, v } from "../../shared/http";
import type { ScopeEnv, Scopes } from "../../shared/scope/scope";
import type { AttachmentService } from "./attachments";
import {
  mediaResponse,
  playbackRequest,
  previewKeepSeconds,
  privateFileResponse,
} from "./private-response";
import { Hono } from "hono";

export function createAttachmentRoutes(services: AttachmentService, scopes: Scopes) {
  return new Hono<ScopeEnv>()
    .post(
      "/messages/transcription",
      v("json", startTranscription),
      scopes.workspace("json"),
      async (c) => respond(c, await services.startTranscription(c.var.scope, c.req.valid("json"))),
    )
    .put(
      "/messages/transcription",
      v("json", finishTranscription),
      scopes.workspace("json"),
      async (c) => respond(c, await services.finishTranscription(c.var.scope, c.req.valid("json"))),
    )
    .get(
      "/records/:entityId/text-preview",
      v("param", recordAttachmentParam),
      v("query", recordAttachmentRequest),
      scopes.workspace("query"),
      async (c) =>
        respond(
          c,
          await services.recordAttachmentTextPreview(
            c.var.scope,
            c.req.valid("param").entityId,
            c.req.valid("query"),
          ),
        ),
    )
    .get(
      "/messages/text-preview",
      v("query", messageAttachmentRequest),
      scopes.workspace("query"),
      async (c) =>
        respond(c, await services.messageAttachmentTextPreview(c.var.scope, c.req.valid("query"))),
    )
    .get(
      "/records/:entityId",
      v("param", recordAttachmentParam),
      v("query", workspaceInput),
      scopes.workspace("query"),
      async (c) =>
        respond(
          c,
          await services.listRecordAttachments(c.var.scope, c.req.valid("param").entityId),
        ),
    )
    .post(
      "/records/:entityId",
      v("param", recordAttachmentParam),
      v("json", addRecordAttachments),
      scopes.workspace("json"),
      async (c) =>
        respond(
          c,
          await services.attachRecordFiles(
            c.var.scope,
            c.req.valid("param").entityId,
            c.req.valid("json"),
          ),
        ),
    )
    .delete(
      "/records/:entityId",
      v("param", recordAttachmentParam),
      v("json", recordAttachmentRequest),
      scopes.workspace("json"),
      async (c) =>
        respond(
          c,
          await services.removeRecordAttachment(
            c.var.scope,
            c.req.valid("param").entityId,
            c.req.valid("json"),
          ),
        ),
    )
    .get(
      "/records/:entityId/content",
      v("param", recordAttachmentParam),
      v("query", recordAttachmentRequest),
      scopes.workspace("query"),
      async (c) =>
        mediaResponse(
          c,
          await services.recordAttachmentContent(
            c.var.scope,
            c.req.valid("param").entityId,
            c.req.valid("query"),
            playbackRequest(c),
          ),
        ),
    )
    .get(
      "/records/:entityId/playback",
      v("param", recordAttachmentParam),
      v("query", recordAttachmentRequest),
      scopes.workspace("query"),
      async (c) =>
        mediaResponse(
          c,
          await services.recordAttachmentPlayback(
            c.var.scope,
            c.req.valid("param").entityId,
            c.req.valid("query"),
            playbackRequest(c),
          ),
        ),
    )
    .get("/tasks/source", v("query", taskAttachmentTarget), scopes.workspace("query"), async (c) =>
      respond(c, await services.listTaskSourceAttachments(c.var.scope, c.req.valid("query"))),
    )
    .get(
      "/messages/preview",
      v("query", messageAttachmentRequest),
      scopes.workspace("query"),
      async (c) => {
        const result = await services.messageAttachmentPreview(c.var.scope, c.req.valid("query"));
        if (!result.success) return respond(c, result);
        return privateFileResponse(c, result.data.bytes, {
          disposition: "inline",
          type: "image/webp",
          keepSeconds: previewKeepSeconds,
        });
      },
    )
    .get(
      "/messages/playback",
      v("query", messageAttachmentRequest),
      scopes.workspace("query"),
      async (c) =>
        mediaResponse(
          c,
          await services.messageAttachmentPlayback(
            c.var.scope,
            c.req.valid("query"),
            playbackRequest(c),
          ),
        ),
    )
    .get(
      "/messages/content",
      v("query", messageAttachmentRequest),
      scopes.workspace("query"),
      async (c) =>
        mediaResponse(
          c,
          await services.messageAttachmentContent(
            c.var.scope,
            c.req.valid("query"),
            playbackRequest(c),
          ),
        ),
    );
}
