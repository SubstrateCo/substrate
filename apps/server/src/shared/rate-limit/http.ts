import { publicFailure } from "@substrate/contracts/result";

import { respond } from "../http";
import { securityEvent } from "../security/events";
import type { RequestEnv } from "../security/request";
import { ServiceError } from "../service-result";
import { admit } from "./admission";
import { admissionIp } from "./identity";
import { isControlPath, productPath, ratePolicies } from "./policies";
import type { RateLimiter, RatePolicy } from "./types";
import type { Context } from "hono";
import { createMiddleware } from "hono/factory";

export type RateLimitEnv = RequestEnv & { Variables: { rateLimitIp: string | null } };

export function rateFailure(c: Context, error: ServiceError) {
  if (error.code !== "RATE_LIMITED" && error.code !== "SERVICE_UNAVAILABLE") throw error;
  if (error.code === "SERVICE_UNAVAILABLE")
    securityEvent({
      event: "rate_limit.denied",
      outcome: "error",
      reason: "admission_unavailable",
    });
  const result = publicFailure(error.code, error.message);
  result.error.retryAfterSeconds = error.retryAfterSeconds;
  c.header("Cache-Control", "no-store");
  if (c.req.path.startsWith("/api/auth/")) {
    if (error.retryAfterSeconds !== undefined)
      c.header("Retry-After", String(error.retryAfterSeconds));
    return c.json(
      { code: error.code, message: error.message },
      error.code === "RATE_LIMITED" ? 429 : 503,
    );
  }
  return respond(c, result);
}

export function ingressLimit(limiter: RateLimiter) {
  return createMiddleware<RateLimitEnv>(async (c, next) => {
    const ip = admissionIp(c.get("sourceIp"));
    c.set("rateLimitIp", ip);
    if (c.req.method === "OPTIONS" || c.req.path === "/api/webhooks/stripe") return next();
    const path = productPath(c.req.path);
    let policy: RatePolicy = ratePolicies.ingress;
    if (path === "/realtime") policy = ratePolicies.realtime;
    else if (isControlPath(path)) policy = ratePolicies.controlIngress;
    else if (c.req.path.startsWith("/api/auth/")) policy = ratePolicies.authIngress;
    try {
      await admit(limiter, policy, [ip ?? "unknown"]);
    } catch (error) {
      if (!(error instanceof ServiceError)) throw error;
      return rateFailure(c, error);
    }
    // No response mutation on successful WebSocket upgrades.
    await next();
  });
}

export async function userLimit(limiter: RateLimiter, c: Context, userId: string) {
  const path = productPath(c.req.path);
  let policy: RatePolicy = ratePolicies.writes;
  if (isControlPath(path)) policy = ratePolicies.control;
  else if (path === "/mcp/call") policy = ratePolicies.toolCalls;
  else if (["GET", "HEAD"].includes(c.req.method)) policy = ratePolicies.reads;
  await admit(limiter, policy, [userId]);
}
