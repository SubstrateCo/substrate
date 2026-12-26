import {
  createFolder,
  libraryQuery,
  libraryRecordTypes,
  saveFile,
  updateFileRecordInput,
} from "@substrate/contracts/files/library";
import { workspaceInput } from "@substrate/contracts/workspace";

import type { Endpoints } from "../../shared/endpoint";
import { respond, v } from "../../shared/http";
import type { LibraryService } from "./library-service";
import {
  mediaResponse,
  playbackRequest,
  privateImageResponse,
  privateRedirect,
} from "./private-response";
import { Hono } from "hono";
import { z } from "zod";

const recordQuery = workspaceInput.extend({ recordId: z.uuid() });
const imageQuery = recordQuery.extend({ version: z.string().optional() });
const shareInput = recordQuery.extend({
  actorEntityId: z.uuid(),
  level: z.enum(["view", "comment", "edit", "owner"]).nullable(),
});
const attachInput = recordQuery.extend({ fileRecordId: z.uuid() });

export function createLibraryRoutes(service: LibraryService, ep: Endpoints) {
  return new Hono()
    .get(
      "/",
      ...ep.workspace("query", libraryQuery, (s, query) => {
        const { organizationId: _, root, ...input } = query;
        return s.repositories.library.list({
          ...input,
          parentFolderId: root ? null : input.parentFolderId,
        });
      }),
    )
    .get(
      "/record",
      ...ep.workspace("query", recordQuery, (s, { recordId }) =>
        s.repositories.library.get(recordId),
      ),
    )
    .get(
      "/access",
      ...ep.workspace("query", recordQuery, (s, { recordId }) =>
        s.repositories.library.access(recordId),
      ),
    )
    .post(
      "/share",
      ...ep.workspace("json", shareInput, async (s, { recordId, actorEntityId, level }) => {
        await ep.publish(
          await s.repositories.permissions.change({
            entityId: recordId,
            actorEntityId,
            level,
            type: libraryRecordTypes,
          }),
        );
        return { shared: true };
      }),
    )
    .post(
      "/attach",
      ...ep.workspaceWrite("json", attachInput, (s, { recordId, fileRecordId }) =>
        s.repositories.transaction(async (repos) => {
          const file = await repos.library.content(fileRecordId);
          return repos.files.addResolvedFile(recordId, file.id, true);
        }),
      ),
    )
    .get("/playback", v("query", recordQuery), ep.scopes.workspace("query"), async (c) =>
      mediaResponse(
        c,
        await service.playback(c.var.scope, c.req.valid("query").recordId, playbackRequest(c)),
      ),
    )
    .get("/download", v("query", recordQuery), ep.scopes.workspace("query"), async (c) => {
      const result = await service.content(c.var.scope, c.req.valid("query").recordId);
      if (!result.success) return respond(c, result);
      return privateRedirect(c, result.data.url);
    })
    .get(
      "/preview",
      ...ep.workspaceResult("query", recordQuery, (s, { recordId }) =>
        service.preview(s, recordId),
      ),
    )
    .get("/image", v("query", imageQuery), ep.scopes.workspace("query"), async (c) =>
      privateImageResponse(c, await service.image(c.var.scope, c.req.valid("query").recordId)),
    )
    .post(
      "/folders",
      ...ep.workspaceWrite("json", workspaceInput.extend(createFolder.shape), (s, body) => {
        const { organizationId: _, ...input } = body;
        return s.repositories.library.createFolder(input);
      }),
    )
    .post(
      "/save",
      ...ep.workspaceWrite("json", workspaceInput.extend(saveFile.shape), (s, body) => {
        const { organizationId: _, ...input } = body;
        return s.repositories.library.save(input);
      }),
    )
    .post(
      "/update",
      ...ep.workspaceWrite("json", updateFileRecordInput, (s, body) => {
        const { organizationId: _, ...input } = body;
        return s.repositories.library.update(input);
      }),
    )
    .post(
      "/delete",
      ...ep.workspace("json", recordQuery, async (s, { recordId }) => {
        await ep.publish(await s.repositories.library.delete(recordId));
        return { deleted: true as const };
      }),
    );
}
