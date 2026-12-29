import { mcpCall } from "@substrate/contracts/agent-tools/tools";
import { MAX_FILE_BYTES } from "@substrate/contracts/files/input";
import { publicFailure } from "@substrate/contracts/result";

import { respond, respondAccepted, v } from "../../shared/http";
import type { ScopeEnv, Scopes } from "../../shared/scope/scope";
import type { MachineWorkspaceScope } from "../../shared/scope/types";
import type { McpService } from "./service";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";

export function createMcpRoutes(service: McpService, scopes: Scopes) {
  return new Hono<ScopeEnv<MachineWorkspaceScope>>().post(
    "/call",
    bodyLimit({
      maxSize: 4 * Math.ceil(MAX_FILE_BYTES / 3) + 16 * 1024,
      onError: (c) => respond(c, publicFailure("PAYLOAD_TOO_LARGE", "Request body is too large.")),
    }),
    scopes.authenticated("device"),
    v("json", mcpCall),
    scopes.machineMember("json"),
    async (c) => {
      const result = await service.callAgentTool(c.var.scope, c.req.valid("json"));
      if ("pending" in result) return respondAccepted(c, result.pending);
      return respond(c, result);
    },
  );
}
