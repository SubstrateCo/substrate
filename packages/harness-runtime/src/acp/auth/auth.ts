import { harnessAuthAccountSchema } from "@substrate/contracts/harness-runtime";

import { runtimeLimits } from "../../limits.ts";
import { acpAuthState, type AcpAuthMethod, type AcpAuthStatus } from "../api.ts";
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

// T3Code's AntigravityDriver uses `agy acp --login` because ACP authenticate can
// try to open a browser on the host instead of giving the client a link.
export function isAntigravityTerminalLogin(method: AcpAuthMethod): boolean {
  return (
    method.id === "terminal-login" &&
    method.type === "terminal" &&
    method.args?.length === 1 &&
    method.args[0] === "--login"
  );
}

export function requestUrl(
  input: { mode: string; message: string; url?: string; elicitationId?: string },
  signal: AbortSignal,
  handlers: AcpDriverHandlers,
) {
  const parsed = urlSchema.safeParse(input);
  return parsed.success && handlers.urlRequest
    ? handlers.urlRequest(parsed.data, signal)
    : { action: "decline" as const };
}

/** Ignore malformed display fields; never retain provider metadata or credentials. */
export function authSnapshot(input: {
  state: string;
  accounts?: readonly unknown[] | null;
}): AcpAuthStatus {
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
