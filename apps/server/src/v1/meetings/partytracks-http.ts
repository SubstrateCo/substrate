import { serviceErrorCodes, type ServiceResult } from "@substrate/contracts/result";

import { respond } from "../../shared/http";
import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import { z } from "zod";

const serviceFailure = z.object({
  success: z.literal(false),
  error: z.object({ code: z.enum(serviceErrorCodes), message: z.string().max(512) }),
});

export function sdkResponse<T>(c: Context, result: ServiceResult<T>) {
  return result.success ? c.json(result.data) : respond(c, result);
}

export const partytracksErrors = createMiddleware(async (c, next) => {
  await next();
  if (c.res.status < 400) return;
  // Run outside the HTTP gates but inside compression: the SDK needs readable error JSON.
  const status = c.res.status;
  const failure = serviceFailure.safeParse(
    await c.res
      .clone()
      .json()
      .catch(() => null),
  );
  c.header("Content-Length", undefined);
  c.res = Response.json(
    {
      errorCode: failure.success ? failure.data.error.code : `HTTP_${status}`,
      errorDescription: failure.success
        ? failure.data.error.message
        : "Meeting media is unavailable. Reconnect to try again.",
    },
    { status },
  );
});
