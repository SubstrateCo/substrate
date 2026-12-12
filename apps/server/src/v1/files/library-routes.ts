import {
  createFolder,
  libraryQuery,
  saveFile,
  updateFileRecordInput,
} from "@substrate/contracts/files/library";
import { workspaceInput } from "@substrate/contracts/workspace";

import { respond, v } from "../../shared/http";
import type { ScopeEnv, Scopes } from "../../shared/scope/scope";
import type { LibraryService } from "./library-service";
import {
  mediaResponse,
  playbackRequest,
  previewKeepSeconds,
  privateFileResponse,
  privateRedirect,
} from "./private-response";
import { Hono } from "hono";
import { z } from "zod";

const recordQuery = workspaceInput.extend({ recordId: z.uuid() });
const shareInput = recordQuery.extend({
  actorEntityId: z.uuid(),
  level: z.enum(["view", "comment", "edit", "owner"]).nullable(),
});
const attachInput = recordQuery.extend({ fileRecordId: z.uuid() });
export function createLibraryRoutes(service: LibraryService, scopes: Scopes) {
  return new Hono<ScopeEnv>()
    .get("/", v("query", libraryQuery), scopes.workspace("query"), async (c) => {
      const { organizationId: _, root, ...input } = c.req.valid("query");
      return respond(
        c,
        await service.list(c.var.scope, {
          ...input,
          parentFolderId: root ? null : input.parentFolderId,
        }),
      );
    })
    .get("/record", v("query", recordQuery), scopes.workspace("query"), async (c) =>
      respond(c, await service.get(c.var.scope, c.req.valid("query").recordId)),
    )
    .get("/access", v("query", recordQuery), scopes.workspace("query"), async (c) =>
      respond(c, await service.access(c.var.scope, c.req.valid("query").recordId)),
    )
    .post("/share", v("json", shareInput), scopes.workspace("json"), async (c) => {
      const input = c.req.valid("json");
      return respond(
        c,
        await service.share(c.var.scope, input.recordId, input.actorEntityId, input.level),
      );
    })
    .post("/attach", v("json", attachInput), scopes.workspace("json"), async (c) => {
      const input = c.req.valid("json");
      return respond(c, await service.attach(c.var.scope, input.recordId, input.fileRecordId));
    })
    .get("/content", v("query", recordQuery), scopes.workspace("query"), async (c) =>
      respond(c, await service.content(c.var.scope, c.req.valid("query").recordId)),
    )
    .get("/playback", v("query", recordQuery), scopes.workspace("query"), async (c) =>
      mediaResponse(
        c,
        await service.playback(c.var.scope, c.req.valid("query").recordId, playbackRequest(c)),
      ),
    )
    .get("/download", v("query", recordQuery), scopes.workspace("query"), async (c) => {
      const result = await service.content(c.var.scope, c.req.valid("query").recordId);
      if (!result.success) return respond(c, result);
      return privateRedirect(c, result.data.url);
    })
    .get("/preview", v("query", recordQuery), scopes.workspace("query"), async (c) =>
      respond(c, await service.preview(c.var.scope, c.req.valid("query").recordId)),
    )
    .get("/image", v("query", recordQuery), scopes.workspace("query"), async (c) => {
      const result = await service.image(c.var.scope, c.req.valid("query").recordId);
      if (!result.success) return respond(c, result);
      return privateFileResponse(c, result.data.bytes, {
        disposition: "inline",
        type: "image/webp",
        keepSeconds: previewKeepSeconds,
      });
    })
    .post(
      "/folders",
      v("json", workspaceInput.extend(createFolder.shape)),
      scopes.workspace("json"),
      async (c) => {
        const { organizationId: _, ...input } = c.req.valid("json");
        return respond(c, await service.createFolder(c.var.scope, input));
      },
    )
    .post(
      "/save",
      v("json", workspaceInput.extend(saveFile.shape)),
      scopes.workspace("json"),
      async (c) => {
        const { organizationId: _, ...input } = c.req.valid("json");
        return respond(c, await service.save(c.var.scope, input));
      },
    )
    .post("/update", v("json", updateFileRecordInput), scopes.workspace("json"), async (c) => {
      const { organizationId: _, ...input } = c.req.valid("json");
      return respond(c, await service.update(c.var.scope, input));
    })
    .post("/delete", v("json", recordQuery), scopes.workspace("json"), async (c) =>
      respond(c, await service.delete(c.var.scope, c.req.valid("json").recordId)),
    );
}
