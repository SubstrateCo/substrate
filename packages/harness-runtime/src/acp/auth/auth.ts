import { harnessAuthAccountSchema } from "@substrate/contracts/harness-runtime";

import { runtimeLimits } from "../../limits.ts";
import { acpAuthState, type AcpAuthStatus } from "../api.ts";
import type { AcpDriverHandlers } from "../driver.ts";
import { z } from "zod";

const { accountLimit } = runtimeLimits.auth;

const statusSchema = z.object({
  state: z.string(),
  accounts: z.array(z.unknown()).optional().catch(undefined),
});
const urlSchema = z.object({
  mode: z.literal("url"),
  elicitationId: z.string(),
  url: z.string(),
  message: z.string(),
});

// oxlint-disable-next-line deslop/no-unknown-parameters -- Parses protocol elicitation variants at the driver boundary.
export function requestUrl(input: unknown, signal: AbortSignal, handlers: AcpDriverHandlers) {
  const parsed = urlSchema.safeParse(input);
  return parsed.success && handlers.urlRequest
    ? handlers.urlRequest(parsed.data, signal)
    : { action: "decline" as const };
}

/** Ignore malformed display fields; never retain provider metadata or credentials. */
// oxlint-disable-next-line deslop/no-unknown-parameters -- Parses protocol auth snapshots at the driver boundary.
export function authSnapshot(input: unknown): AcpAuthStatus {
  const parsed = statusSchema.safeParse(input);
  if (!parsed.success) return { state: "unknown" };
  const snapshot: AcpAuthStatus = { state: acpAuthState(parsed.data.state) };
  if (parsed.data.accounts) {
    snapshot.accounts = parsed.data.accounts.slice(0, accountLimit).flatMap((account) => {
      const result = harnessAuthAccountSchema.safeParse(account);
      return result.success ? [result.data] : [];
    });
  }
  return snapshot;
}
