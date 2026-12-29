import {
  approvePairingInput,
  createPairingInput,
  deviceConnectGrantInput,
  exchangePairingInput,
  localPairDeviceInput,
  refreshDeviceCredentialInput,
  updateDeviceCapabilitiesInput,
  updateDeviceNameInput,
  updateDeviceOrganizationsInput,
} from "@substrate/contracts/device-api";

import { respond, v } from "../../shared/http";
import type { RateLimitEnv } from "../../shared/rate-limit/http";
import type { ScopeEnv, Scopes } from "../../shared/scope/scope";
import type { UserScope } from "../../shared/scope/types";
import { relayResponse } from "./relay/http";
import type { DeviceService } from "./service";
import { Hono } from "hono";
import { z } from "zod";

const id = z.object({ id: z.uuid() });
const userCode = z.object({ userCode: z.string().min(1).max(30) });
export function createDeviceRoutes(service: DeviceService, scopes: Scopes) {
  return new Hono<ScopeEnv<UserScope> & RateLimitEnv>()
    .use("*", async (c, next) => {
      c.header("Cache-Control", "no-store");
      await next();
    })
    .post("/pairings", v("json", createPairingInput), async (c) =>
      respond(c, await service.createPairing(c.req.valid("json"), c.get("rateLimitIp") ?? null)),
    )
    .post("/pairings/:id/exchange", v("param", id), v("json", exchangePairingInput), async (c) =>
      respond(
        c,
        await service.exchange(
          c.req.valid("param").id,
          c.req.valid("json").deviceCode,
          c.get("rateLimitIp") ?? null,
        ),
      ),
    )
    .post("/credentials/refresh", v("json", refreshDeviceCredentialInput), async (c) =>
      respond(
        c,
        await service.refresh(c.req.valid("json").deviceRefreshToken, c.get("rateLimitIp") ?? null),
      ),
    )
    .get("/me", async (c) => respond(c, await service.me(c.req.raw.headers)))
    .post("/me/capabilities", v("json", updateDeviceCapabilitiesInput), async (c) =>
      respond(c, await service.capabilities(c.req.raw.headers, c.req.valid("json"))),
    )
    .get("/", scopes.user(), async (c) => respond(c, await service.list(c.var.scope.userId)))
    .get("/:id/relay/*", scopes.user(), v("param", id), (c) =>
      relayResponse(c, service, c.var.scope.userId, c.req.valid("param").id),
    )
    .post("/:id/relay/*", scopes.user(), v("param", id), (c) =>
      relayResponse(c, service, c.var.scope.userId, c.req.valid("param").id),
    )
    .get("/pairings/:userCode", scopes.user(), v("param", userCode), async (c) =>
      respond(c, await service.lookup(c.var.scope.userId, c.req.valid("param").userCode)),
    )
    .post(
      "/pairings/:id/approve",
      scopes.user(),
      v("param", id),
      v("json", approvePairingInput),
      async (c) =>
        respond(
          c,
          await service.approve(c.var.scope.userId, c.req.valid("param").id, c.req.valid("json")),
        ),
    )
    .post("/pairings/:id/reject", scopes.user(), v("param", id), async (c) =>
      respond(c, await service.reject(c.var.scope.userId, c.req.valid("param").id)),
    )
    .post("/local-pair", scopes.user(), v("json", localPairDeviceInput), async (c) =>
      respond(c, await service.localPair(c.var.scope.userId, c.req.valid("json"))),
    )
    .patch("/:id", scopes.user(), v("param", id), v("json", updateDeviceNameInput), async (c) =>
      respond(
        c,
        await service.rename(
          c.var.scope.userId,
          c.req.valid("param").id,
          c.req.valid("json").customName,
        ),
      ),
    )
    .patch(
      "/:id/organizations",
      scopes.user(),
      v("param", id),
      v("json", updateDeviceOrganizationsInput),
      async (c) =>
        respond(
          c,
          await service.organizations(
            c.var.scope.userId,
            c.req.valid("param").id,
            c.req.valid("json").organizationIds,
          ),
        ),
    )
    .post("/:id/revoke", scopes.user(), v("param", id), async (c) =>
      respond(c, await service.revoke(c.var.scope.userId, c.req.valid("param").id)),
    )
    .post(
      "/:id/connect-grant",
      scopes.user(),
      v("param", id),
      v("json", deviceConnectGrantInput),
      async (c) =>
        respond(
          c,
          await service.connectGrant(
            c.var.scope.userId,
            c.req.valid("param").id,
            c.req.valid("json"),
          ),
        ),
    );
}
