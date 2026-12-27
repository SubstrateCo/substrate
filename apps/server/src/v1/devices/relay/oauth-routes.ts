import { deviceOAuthCallbackQuery } from "@substrate/contracts/device-api";

import { v } from "../../../shared/http";
import type { ScopeEnv, Scopes } from "../../../shared/scope/scope";
import type { UserScope } from "../../../shared/scope/types";
import type { DeviceService } from "../service";
import { oauthCallbackHeaders, oauthCallbackResponse } from "./http";
import { Hono } from "hono";

export function createDeviceOAuthRoutes(service: DeviceService, scopes: Scopes) {
  return new Hono<ScopeEnv<UserScope>>()
    .use("/devices/oauth/callback", async (c, next) => {
      for (const [key, value] of Object.entries(oauthCallbackHeaders)) c.header(key, value);
      await next();
    })
    .get("/devices/oauth/callback", scopes.user(), v("query", deviceOAuthCallbackQuery), (c) =>
      oauthCallbackResponse(c, service, c.var.scope.userId, c.req.valid("query")),
    );
}
