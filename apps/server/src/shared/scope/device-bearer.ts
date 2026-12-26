import { runtimeEpochHeader } from "@substrate/contracts/device-api";

import { ServiceError } from "../service-result";
import { z } from "zod";

export function deviceBearerToken(headers: Headers) {
  const authorization = headers.get("authorization");
  if (!authorization?.startsWith("Bearer sda_")) return null;
  const token = authorization.slice(7);
  if (!/^sda_[A-Za-z0-9_-]{43}$/.test(token))
    throw new ServiceError("UNAUTHENTICATED", "Invalid device credential.");
  return token;
}

export function deviceRuntimeEpoch(headers: Headers) {
  const value = headers.get(runtimeEpochHeader);
  if (value === null) return undefined;
  const parsed = z
    .string()
    .regex(/^[1-9]\d*$/)
    .pipe(z.coerce.number<string>().int().positive().max(Number.MAX_SAFE_INTEGER))
    .safeParse(value);
  if (!parsed.success) throw new ServiceError("FORBIDDEN", "Invalid runtime epoch.");
  return parsed.data;
}
