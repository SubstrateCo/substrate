import { utcTimestamp } from "./timestamps.ts";
import { organizationId } from "./workspace.ts";
import { z } from "zod";

export const accessRequestDecision = z.strictObject({
  organizationId,
  accessRequestId: z.uuid(),
  decision: z.enum(["approve", "deny"]),
});
export type AccessDecision = z.output<typeof accessRequestDecision>["decision"];

export const attentionSummary = z.strictObject({
  count: z.number().int().nonnegative(),
  organizations: z.array(
    z.strictObject({
      organizationId: z.string(),
      count: z.number().int().nonnegative(),
    }),
  ),
  /**
   * The stored account time zone that decides what is due today, or null when none is stored. A
   * client compares it with its own zone without reading the notification settings.
   */
  timeZone: z.string().nullable(),
});

export type AttentionSummary = z.infer<typeof attentionSummary>;

const agentAlertKinds = ["question", "approval", "recovery", "routine"] as const;

/**
 * An agent's Needs you item or a routine awaiting approval, as an operating system alert. `key` is
 * the Focus key the attention summary counts. The text shows only what the Needs you list shows
 * the owner. `alert` applies the account and workspace notification settings now.
 */
export const agentAlert = z.object({
  key: z.string().min(1).max(200),
  organizationId: z.string().min(1),
  kind: z.enum(agentAlertKinds),
  agentName: z.string().max(500),
  title: z.string().max(1000),
  body: z.string().max(2000),
  createdAt: utcTimestamp,
  alert: z.boolean(),
});
export type AgentAlert = z.infer<typeof agentAlert>;

export function badgeLabel(count: number) {
  if (count <= 0) return "";
  return count > 99 ? "99+" : String(count);
}
