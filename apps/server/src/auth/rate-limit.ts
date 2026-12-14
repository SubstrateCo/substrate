import { canonicalIpHeader } from "../shared/rate-limit/identity";
import type { RateLimiter } from "../shared/rate-limit/types";
import { APIError } from "better-auth/api";

export function authRateLimit(limiter: RateLimiter) {
  return {
    enabled: true,
    customStorage: {
      async consume(key: string, rule: { window: number; max: number }) {
        try {
          const decision = await limiter.consume(
            {
              name: "auth",
              kind: "window",
              capacity: rule.max,
              windowSeconds: rule.window,
            },
            [key],
          );
          return {
            allowed: decision.allowed,
            retryAfter: decision.allowed ? null : decision.retryAfterSeconds,
          };
        } catch {
          throw new APIError("SERVICE_UNAVAILABLE", {
            message: "Sign-in is temporarily unavailable. Try again shortly.",
          });
        }
      },
    },
  };
}

export const authIpOptions = { ipAddressHeaders: [canonicalIpHeader] };

export function authAdmissionHandler(handler: (request: Request) => Promise<Response>) {
  return async (request: Request) => {
    try {
      return await handler(request);
    } catch (error) {
      // Better Auth's on-request storage hook can reject outside its endpoint error handler.
      // Preserve the native auth error protocol instead of the application's result envelope.
      if (!(error instanceof APIError) || error.status !== "SERVICE_UNAVAILABLE") throw error;
      return Response.json(
        {
          code: "SERVICE_UNAVAILABLE",
          message: error.body?.message,
        },
        { status: 503, headers: { "Retry-After": "1", "Cache-Control": "no-store" } },
      );
    }
  };
}
