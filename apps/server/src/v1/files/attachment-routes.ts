import {
  addRecordAttachments,
  recordAttachmentParam,
  recordAttachmentRequest,
  taskAttachmentTarget,
  messageAttachmentRequest,
} from "@substrate/contracts/files/attachments";
import { startTranscription, finishTranscription } from "@substrate/contracts/files/transcription";
import { workspaceInput } from "@substrate/contracts/workspace";

import type { Endpoints } from "../../shared/endpoint";
import { v } from "../../shared/http";
import type { AttachmentService } from "./attachments";
import {
  mediaResponse,
  playbackRequest,
  previewKeepSeconds,
  privateImageResponse,
} from "./private-response";
import { Hono } from "hono";

export function createAttachmentRoutes(services: AttachmentService, ep: Endpoints) {
  return new Hono()
    .post(
      "/messages/transcription",
      ...ep.workspaceWrite("json", startTranscription, (s, input) =>
        s.repositories.files.startTranscription(input),
      ),
    )
    .put(
      "/messages/transcription",
      ...ep.workspaceWrite("json", finishTranscription, (s, input) =>
        s.repositories.files.finishTranscription(input),
      ),
    )
    .get(
      "/records/:entityId/text-preview",
      ...ep.workspaceParamResult(
        recordAttachmentParam,
        "query",
        recordAttachmentRequest,
        (s, { entityId }, input) => services.recordAttachmentTextPreview(s, entityId, input),
      ),
    )
    .get(
      "/messages/text-preview",
      ...ep.workspaceResult("query", messageAttachmentRequest, (s, input) =>
        services.messageAttachmentTextPreview(s, input),
      ),
    )
    .get(
      "/records/:entityId",
      ...ep.workspaceParam(recordAttachmentParam, "query", workspaceInput, (s, { entityId }) =>
        s.repositories.files.list(entityId),
      ),
    )
    .post(
      "/records/:entityId",
      ...ep.workspaceParam(
        recordAttachmentParam,
        "json",
        addRecordAttachments,
        async (s, { entityId }, input) => {
          await ep.publish(await s.repositories.files.add(entityId, input.attachmentFileIds));
          return { entityId };
        },
      ),
    )
    .delete(
      "/records/:entityId",
      ...ep.workspaceParam(
        recordAttachmentParam,
        "json",
        recordAttachmentRequest,
        async (s, { entityId }, input) => {
          await ep.publish(await s.repositories.files.remove(entityId, input.attachmentId));
          return { attachmentId: input.attachmentId };
        },
      ),
    )
    .get(
      "/records/:entityId/content",
      v("param", recordAttachmentParam),
      v("query", recordAttachmentRequest),
      ep.scopes.workspace("query"),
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
      ep.scopes.workspace("query"),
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
    .get(
      "/tasks/source",
      ...ep.workspace("query", taskAttachmentTarget, (s, input) =>
        s.repositories.files.listTaskSource(input),
      ),
    )
    .get(
      "/messages/preview",
      v("query", messageAttachmentRequest),
      ep.scopes.workspace("query"),
      async (c) =>
        privateImageResponse(
          c,
          await services.messageAttachmentPreview(c.var.scope, c.req.valid("query")),
          { keepSeconds: previewKeepSeconds, immutable: true },
        ),
    )
    .get(
      "/messages/playback",
      v("query", messageAttachmentRequest),
      ep.scopes.workspace("query"),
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
      ep.scopes.workspace("query"),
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
