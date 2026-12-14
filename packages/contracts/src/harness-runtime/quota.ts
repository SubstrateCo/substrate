import { z } from "zod";

const label = z.string().max(1000);
const value = z.number().nonnegative();

/** Account allowances, not session context or token usage. IDs are opaque. */
export const quotaSnapshotSchema = z.object({
  pools: z
    .array(
      z.object({
        poolId: z.string().max(500),
        label: label.optional(),
        description: z.string().max(4000).optional(),
        url: z.url().max(4000).optional(),
        state: z.string().max(100).optional(),
        meters: z
          .array(
            z.object({
              meterId: z.string().max(500),
              label: label.optional(),
              usedPercent: value.optional(),
              used: z.number().optional(),
              limit: z.number().optional(),
              remaining: z.number().optional(),
              unit: z.string().max(100).optional(),
              window: z.string().max(100).optional(),
              resetsAt: z.iso.datetime({ offset: true }).optional(),
              status: z.string().max(100).optional(),
            }),
          )
          .max(100),
      }),
    )
    .max(100),
});
export type QuotaSnapshot = z.infer<typeof quotaSnapshotSchema>;
export type QuotaPool = QuotaSnapshot["pools"][number];
export type QuotaMeter = QuotaPool["meters"][number];

/** A prompt actually stopped. This is independent of support for quota snapshots. */
export const quotaFailureSchema = z.object({
  poolId: z.string().max(500).optional(),
  meterId: z.string().max(500).optional(),
  resetsAt: z.iso.datetime({ offset: true }).optional(),
});
export type QuotaFailure = z.infer<typeof quotaFailureSchema>;

export interface AgentQuotaView extends QuotaSnapshot {
  receivedAt: string;
}
