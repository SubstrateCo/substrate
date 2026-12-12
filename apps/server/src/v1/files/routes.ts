import { createUploadInput, uploadIdParam } from "@substrate/contracts/files/input";
import { workspaceInput } from "@substrate/contracts/workspace";

import { respond, v } from "../../shared/http";
import type { ScopeEnv, Scopes } from "../../shared/scope/scope";
import type { UserScope } from "../../shared/scope/types";
import { privateFileResponse, privateRedirect } from "./private-response";
import type { FileService } from "./service";
import { Hono } from "hono";

export function createFilesRoutes(service: FileService, scopes: Scopes) {
  return new Hono<
    ScopeEnv<UserScope> & { Bindings: Partial<Pick<Bun.Server<unknown>, "timeout">> }
  >()
    .post("/uploads", v("json", createUploadInput), scopes.user(), async (c) =>
      respond(c, await service.createUpload(c.var.scope, c.req.valid("json"))),
    )
    .post("/uploads/:id/complete", v("param", uploadIdParam), scopes.user(), async (c) => {
      // Hashing a large object can outlast Bun's default idle timeout.
      c.env.timeout?.(c.req.raw, 255);
      return respond(c, await service.completeUpload(c.var.scope, c.req.valid("param").id));
    })
    .get("/storage", v("query", workspaceInput), scopes.workspace("query"), async (c) => {
      const { userId, organizationId } = c.var.scope;
      return respond(c, await service.usage({ userId, organizationId }));
    })
    .get("/:id/bytes", v("param", uploadIdParam), scopes.user(), async (c) => {
      const result = await service.bytes(c.var.scope, c.req.valid("param").id);
      if (!result.success) return respond(c, result);
      return privateFileResponse(c, result.data.bytes, {
        disposition: "inline",
        type: "image/webp",
      });
    })
    .get("/:id/content", v("param", uploadIdParam), scopes.user(), async (c) => {
      const result = await service.content(c.var.scope, c.req.valid("param").id);
      if (!result.success) return respond(c, result);
      return privateRedirect(c, result.data.url);
    });
}
