import { workspaceInput } from "@substrate/contracts/messaging/input";
import {
  conversationReadInput,
  threadFollowInput,
  threadFollowingInput,
} from "@substrate/contracts/messaging/read-state";

import { respond, v } from "../../shared/http";
import type { ScopeEnv, Scopes } from "../../shared/scope/scope";
import type { createReadService } from "./read-service";
import { Hono } from "hono";

export function createReadRoutes(service: ReturnType<typeof createReadService>, scopes: Scopes) {
  return new Hono<ScopeEnv>()
    .get("/unread", v("query", workspaceInput), scopes.workspace("query"), async (c) =>
      respond(c, await service.unread(c.var.scope)),
    )
    .post("/read", v("json", conversationReadInput), scopes.workspace("json"), async (c) =>
      respond(c, await service.markRead(c.var.scope, c.req.valid("json"))),
    )
    .get(
      "/threads/following",
      v("query", threadFollowingInput),
      scopes.workspace("query"),
      async (c) => respond(c, await service.threadFollowing(c.var.scope, c.req.valid("query"))),
    )
    .post("/threads/follow", v("json", threadFollowInput), scopes.workspace("json"), async (c) =>
      respond(c, await service.followThread(c.var.scope, c.req.valid("json"))),
    );
}
