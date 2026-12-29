import { publicFailure } from "@substrate/contracts/result";

import { respond } from "../http";
import { securityEvent } from "../security/events";
import { isTrustedOrigin } from "./check";
import { createMiddleware } from "hono/factory";

export function trustedOrigin(trustedOrigins: readonly string[]) {
  return createMiddleware(async (c, next) => {
    const path = c.req.path;
    const devicePublic =
      c.req.method === "POST" &&
      (path === "/api/v1/devices/pairings" ||
        /^\/api\/v1\/devices\/pairings\/[^/]+\/exchange$/.test(path) ||
        path === "/api/v1/devices/credentials/refresh");
    const bearerPath =
      /^\/api\/v1\/(?:devices\/me(?:\/capabilities)?|agent-work\/(?:host|device)\/[^/].*|mcp\/call|mcp-gateway\/.*)$/.test(
        path,
      );
    const machine =
      devicePublic ||
      (bearerPath &&
        /^Bearer sda_[A-Za-z0-9_-]{43}$/.test(c.req.raw.headers.get("authorization") ?? ""));
    if (
      !machine &&
      !["GET", "HEAD", "OPTIONS"].includes(c.req.method) &&
      !isTrustedOrigin(c.req.raw.headers.get("origin"), trustedOrigins)
    ) {
      securityEvent({ event: "access.denied", outcome: "denied", reason: "invalid_origin" });
      return respond(c, publicFailure("FORBIDDEN", "Invalid request origin."));
    }
    await next();
  });
}
