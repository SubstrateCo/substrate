import {
  apiProtocolHeader,
  compatibilityFailure,
  isProductApiPath,
  isSupportedApiProtocol,
} from "@substrate/contracts/compatibility";
import {
  failure,
  publicFailure,
  type ServiceErrorCode,
  type ServiceResult,
} from "@substrate/contracts/result";

import { zValidator, type Hook } from "@hono/zod-validator";
import type { Context, Env, TypedResponse, ValidationTargets } from "hono";
import { createMiddleware } from "hono/factory";
import type { UnofficialStatusCode } from "hono/utils/http-status";
import type { JSONParsed } from "hono/utils/types";
import type { z } from "zod";

const statuses = {
  INVALID_INPUT: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  APP_DISABLED: 403,
  WORKSPACE_CHANGED: 403,
  BILLING_REQUIRED: 402,
  NOT_FOUND: 404,
  CONFLICT: 409,
  CLIENT_INCOMPATIBLE: 409,
  PAYLOAD_TOO_LARGE: 413,
  // The request is valid; the organization's stored files leave no room for it.
  STORAGE_QUOTA_EXCEEDED: 409,
  RATE_LIMITED: 429,
  SERVICE_UNAVAILABLE: 503,
  INTERNAL_ERROR: 500,
} as const satisfies Record<ServiceErrorCode, number>;

export function respond<T extends ServiceResult<unknown>>(c: Context, result: T) {
  // The length lets compression leave small bodies alone: compressing them only adds bytes.
  const body = JSON.stringify(result);
  const status = result.success ? 200 : statuses[result.error.code];
  if (!result.success && result.error.retryAfterSeconds !== undefined)
    c.header("Retry-After", String(result.error.retryAfterSeconds));
  c.header("Content-Length", String(Buffer.byteLength(body)));
  c.header("Content-Type", "application/json; charset=UTF-8");
  const response: Response = c.body(body, status);
  // SAFETY: The body is JSON-serialized from `result`, so retain the same RPC response type as c.json(result, status).
  return response as Response & TypedResponse<JSONParsed<T>, typeof status, "json">;
}

export function respondAccepted<T extends { success: false }>(c: Context, body: T) {
  return c.json(body, 202);
}

export async function respondCancellable<T extends ServiceResult<unknown>>(
  c: Context,
  work: (signal: AbortSignal) => Promise<T>,
) {
  const signal = c.req.raw.signal;
  try {
    return respond(c, await work(signal));
  } catch (error) {
    if (signal.aborted) {
      // SAFETY: Hono uses this marker for unofficial statuses; 499 means client cancellation.
      return c.json(failure("INVALID_INPUT", "Request cancelled."), 499 as UnofficialStatusCode);
    }
    throw error;
  }
}

export const validationHook = ((result, c) => {
  if (!result.success) return respond(c, publicFailure("INVALID_INPUT", "Invalid request input."));
}) satisfies Hook<unknown, Env, string>;

export const v = <T extends keyof ValidationTargets, S extends z.ZodType>(target: T, schema: S) =>
  zValidator(target, schema, validationHook);

// Browser navigations cannot set headers. These routes return stable bytes, redirects,
// or exports, not versioned application JSON. Their own access checks still apply.
const browserNavigation =
  /^\/api\/(?:v1|mobile)\/(?:files\/pictures\/(?:avatar|organization-logo|project-icon)\/[^/]+(?:\/bytes)?|files\/[^/]+\/(?:bytes|content)|files\/attachments\/(?:messages\/(?:preview|content)|records\/[^/]+\/content)|file-library\/(?:image|download)|(?:tasks|crm|contacts)\/export|integrations\/google\/link\/start)$/;

export const requireCompatibleClient = createMiddleware(async (c, next) => {
  if (!isProductApiPath(c.req.path)) return next();
  if (c.req.method === "GET" && browserNavigation.test(c.req.path)) return next();
  if (isSupportedApiProtocol(c.req.header(apiProtocolHeader))) return next();
  c.header("Cache-Control", "no-store");
  return c.json(compatibilityFailure(), 409);
});
