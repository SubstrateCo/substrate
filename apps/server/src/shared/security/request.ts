import { sourceIp, type IpSource } from "../rate-limit/identity";
import { securityEvent, withSecurityContext, type SecurityLog } from "./events";
import { getConnInfo } from "@hono/bun";
import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import { matchedRoutes } from "hono/route";

function requestRoute(c: Context): string {
  const routes = matchedRoutes(c);
  for (let index = routes.length - 1; index >= 0; index--) {
    const route = routes[index]!;
    if (route.path === "*" || route.path === "/*") continue;
    if (route.method === "ALL" && route.path.endsWith("/*") && route.path !== "/api/auth/*")
      continue;
    return route.path;
  }
  return "unmatched";
}

export function securityRequests(source: IpSource, log?: SecurityLog) {
  return createMiddleware(async (c, next) => {
    const requestId = crypto.randomUUID();
    const started = performance.now();
    let peer: string | undefined;
    if (source === "direct" && c.env) peer = getConnInfo(c).remote.address;
    return withSecurityContext(
      { requestId, method: c.req.method, clientIp: sourceIp(c.req.raw.headers, source, peer) },
      async () => {
        await next();
        // Bun's successful upgrade response can have no status.
        const status = Number.isFinite(c.res.status) ? c.res.status : 101;
        if (status !== 101) c.header("X-Request-Id", requestId);
        if (
          (c.req.path === "/health" || c.req.path === "/ready" || c.req.method === "OPTIONS") &&
          status < 400
        )
          return;
        let outcome: "error" | "failure" | "success" = "success";
        if (status >= 500) outcome = "error";
        else if (status >= 400) outcome = "failure";
        securityEvent({
          event: "http.request",
          outcome,
          status,
          route: requestRoute(c),
          durationMs: Math.max(0, performance.now() - started),
        });
      },
      log,
    );
  });
}
