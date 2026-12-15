import { quotaFailureSchema, quotaSnapshotSchema } from "@substrate/contracts/harness-runtime";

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
const exceeded = z.object({
  code: z.literal(-32003),
  data: z.record(z.string(), z.unknown()).nullish().catch(undefined),
});

// oxlint-disable-next-line deslop/no-unknown-parameters -- Parses ACP wire quota snapshots.
export function quotaSnapshot(value: unknown) {
  return quotaSnapshotSchema.parse(wireSnapshot.parse(value));
}

// oxlint-disable-next-line deslop/no-unknown-parameters -- Classifies caught native request errors.
export function quotaFailure(error: unknown) {
  const parsed = exceeded.safeParse(error instanceof HarnessError ? error.cause : error);
  if (!parsed.success) return undefined;
  return quotaFailureSchema.safeParse(optionalFields(parsed.data.data ?? {})).data ?? {};
}
