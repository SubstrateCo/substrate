import { publicFailure } from "@substrate/contracts/result";

import { respond } from "../http";
import { securityEvent } from "../security/events";
import { isTrustedOrigin } from "./check";
import { createMiddleware } from "hono/factory";

export function trustedOrigin(trustedOrigins: readonly string[]) {
  return createMiddleware(async (c, next) => {
    if (
      !["GET", "HEAD", "OPTIONS"].includes(c.req.method) &&
      !isTrustedOrigin(c.req.raw.headers.get("origin"), trustedOrigins)
    ) {
      securityEvent({ event: "access.denied", outcome: "denied", reason: "invalid_origin" });
      return respond(c, publicFailure("FORBIDDEN", "Invalid request origin."));
    }
    await next();
  });
}
