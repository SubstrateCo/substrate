import {
  quotaFailureSchema,
  quotaSnapshotSchema,
  type QuotaFailure,
} from "@substrate/contracts/harness-runtime";

import { HarnessError } from "../errors.ts";
import { z } from "zod";

// ACP permits null for every optional quota field. Keep that wire detail in the adapter.
// oxlint-disable-next-line deslop/no-unsafe-dictionary-type -- Raw ACP fields are normalized before the shared quota schema parses them.
const optionalFields = (entry: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(entry).filter(([, value]) => value != null));
const wireSnapshot = z.object({
  pools: z.array(
    z
      .object({
        meters: z.array(z.record(z.string(), z.unknown()).transform(optionalFields)),
      })
      .catchall(z.unknown())
      .transform(optionalFields),
  ),
});
const nativeError = z.object({
  code: z.number().optional(),
  message: z.string().optional(),
  data: z.record(z.string(), z.unknown()).nullish().catch(undefined),
});

const isoResetTime = z.iso.datetime({ offset: true });
export function quotaResetTime(value: string | undefined) {
  const iso = isoResetTime.safeParse(value).data;
  if (!iso) return undefined;
  const timestamp = Date.parse(iso);
  return timestamp > 0 ? new Date(timestamp).toISOString() : undefined;
}

// oxlint-disable-next-line deslop/no-unknown-parameters -- Parses ACP wire quota snapshots.
export function quotaSnapshot(value: unknown) {
  return quotaSnapshotSchema.parse(wireSnapshot.parse(value));
}

export interface QuotaPolicy {
  providerErrors?(
    native: z.output<typeof nativeError> | undefined,
    details: QuotaFailure,
  ): QuotaFailure | undefined;
  cliUsage?: "antigravity";
}

// oxlint-disable-next-line deslop/no-unknown-parameters -- Classifies caught native request errors.
export function quotaFailure(error: unknown, policy: QuotaPolicy = {}) {
  const native = nativeError.safeParse(error instanceof HarnessError ? error.cause : error).data;
  const details = quotaFailureSchema.safeParse(optionalFields(native?.data ?? {})).data ?? {};
  if (native?.code === -32003) return details;
  return policy.providerErrors?.(native, details);
}
