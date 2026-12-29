import { managedGatewayRequest } from "@substrate/contracts/mcp-connections";

import { respond, v } from "../../shared/http";
import type { ScopeEnv, Scopes } from "../../shared/scope/scope";
import type { DeviceScope } from "../../shared/scope/types";
import type { ManagedGatewayService } from "./service";
import { Hono } from "hono";

export function createManagedGatewayRoutes(service: ManagedGatewayService, scopes: Scopes) {
  return new Hono<ScopeEnv<DeviceScope>>()
    .post(
      "/list",
      scopes.authenticated("device"),
      v("json", managedGatewayRequest),
      scopes.device("json"),
      async (c) => respond(c, await service.list(c.var.scope, c.req.valid("json"))),
    )
    .post(
      "/describe",
      scopes.authenticated("device"),
      v("json", managedGatewayRequest),
      scopes.device("json"),
      async (c) => respond(c, await service.describe(c.var.scope, c.req.valid("json"))),
    )
    .post(
      "/call",
      scopes.authenticated("device"),
      v("json", managedGatewayRequest),
      scopes.device("json"),
      async (c) =>
        respond(c, await service.call(c.var.scope, c.req.valid("json"), c.req.raw.signal)),
    );
}
