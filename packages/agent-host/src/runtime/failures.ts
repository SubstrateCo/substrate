import {
  harnessCodesWithClassification,
  isHarnessErrorCode,
  isNativeDatabaseLock,
} from "@substrate/contracts/harness-runtime";

import { Predicate, Schema } from "effect";
import { z } from "zod";

const failureFields = () => ({
  code: Schema.String,
  message: Schema.String,
  retryAfterSeconds: Schema.optional(Schema.Number),
  cause: Schema.optional(Schema.Defect()),
});

export class AgentWorkOutageError extends Schema.TaggedError<
  AgentWorkOutageError,
  { readonly brand: unique symbol }
>()("AgentWorkOutageError", failureFields()) {}

export class AgentWorkDefinitiveError extends Schema.TaggedError<
  AgentWorkDefinitiveError,
  { readonly brand: unique symbol }
>()("AgentWorkDefinitiveError", failureFields()) {}

export class AgentWorkReleasedError extends Schema.TaggedError<
  AgentWorkReleasedError,
  { readonly brand: unique symbol }
>()("AgentWorkReleasedError", failureFields()) {}

export type AgentWorkFailure =
  | AgentWorkOutageError
  | AgentWorkDefinitiveError
  | AgentWorkReleasedError;

const outageCodes = new Set([
  "CLIENT_INCOMPATIBLE",
  "RATE_LIMITED",
  "SERVICE_UNAVAILABLE",
  ...harnessCodesWithClassification("transient"),
]);
const releasedCodes = new Set(["CONFLICT", "NOT_FOUND", "FORBIDDEN"]);

export function isAgentWorkFailure(cause: unknown): cause is AgentWorkFailure {
  return (
    cause instanceof AgentWorkOutageError ||
    cause instanceof AgentWorkDefinitiveError ||
    cause instanceof AgentWorkReleasedError
  );
}

/** The one place a wire code becomes a typed failure. */
export function agentWorkFailure(
  code: string,
  message?: string,
  retryAfterSeconds?: number,
): AgentWorkFailure {
  const fields = { code, message: message ?? code, retryAfterSeconds } satisfies {
    code: string;
    message: string;
    retryAfterSeconds?: number;
  };
  if (outageCodes.has(code)) return new AgentWorkOutageError(fields);
  if (releasedCodes.has(code)) return new AgentWorkReleasedError(fields);
  return new AgentWorkDefinitiveError(fields);
}

export type FailureClassification =
  | {
      readonly kind: "outage";
      readonly code: string | undefined;
      readonly retryAfterSeconds: number;
    }
  | {
      readonly kind: "transient";
      readonly code: undefined;
      readonly retryAfterSeconds: number;
    }
  | { readonly kind: "released"; readonly code: string }
  | { readonly kind: "definitive"; readonly code: string };

const codedError = z.object({ code: z.string() });
const retryAfterError = z.object({ retryAfterSeconds: z.number().nonnegative() });

// Only interpret native harness diagnostics, never arbitrary workspace failures.
export function nativeStorageFailure(message: string) {
  if (isNativeDatabaseLock(message)) return "The agent runtime reported a locked database.";
  // OpenCode may send only the outer SQL error. Do not infer contention from it.
  if (/^Failed to execute statement\.?$/i.test(message.trim()))
    return "The agent runtime reported: Failed to execute statement.";
  return undefined;
}

export function classifyFailure(cause: unknown): FailureClassification {
  if (cause instanceof AgentWorkOutageError)
    return {
      kind: "outage",
      code: cause.code,
      retryAfterSeconds: cause.retryAfterSeconds ?? 0,
    };
  if (cause instanceof AgentWorkReleasedError) return { kind: "released", code: cause.code };
  if (cause instanceof AgentWorkDefinitiveError) return { kind: "definitive", code: cause.code };
  // Runtime work wraps harness failures; classify the coded cause inside.
  if (Predicate.isObject(cause) && cause._tag === "RuntimeWorkError" && "cause" in cause)
    return classifyFailure(cause.cause);

  const retryAfterSeconds = retryAfterError.safeParse(cause).data?.retryAfterSeconds ?? 0;
  const code = codedError.safeParse(cause).data?.code;
  if (code !== undefined) {
    if (outageCodes.has(code)) return { kind: "outage", code, retryAfterSeconds };
    if (releasedCodes.has(code)) return { kind: "released", code };
    return { kind: "definitive", code };
  }
  // fetch rejects with a TypeError when the network is gone.
  if (cause instanceof TypeError) return { kind: "outage", code: undefined, retryAfterSeconds };
  return { kind: "transient", code: undefined, retryAfterSeconds };
}

/** Only registry codes and our own copy may leave the desktop; native errors can contain secrets. */
export function startupFailureMessage(code: string | undefined): string {
  const safeCode = isHarnessErrorCode(code) ? code : "unknown";
  let message: string;
  // oxlint-disable-next-line typescript/switch-exhaustiveness-check -- Other registry codes use the support fallback.
  switch (safeCode) {
    case "native-auth-required":
      message =
        "The agent needs you to sign in to its model provider on its home desktop. Sign in, then retry.";
      break;
    case "native-database-locked":
      message =
        "The agent runtime database stayed locked. Wait for other work to finish, then try again.";
      break;
    case "binary-not-found":
      message =
        "The agent software is missing. Install it on the agent's home desktop, then retry.";
      break;
    case "invalid-config":
      message =
        "Check the agent's instructions and skills on its home desktop. Resolve any file conflicts listed in acp.log, then retry.";
      break;
    case "invalid-model":
      message =
        "The selected model is not available. Choose another model in the agent's settings, then retry.";
      break;
    case "invalid-workspace":
      message =
        "The agent's working folder is missing or can't be used. Choose another folder in its settings on the home desktop, then retry.";
      break;
    case "resume-failed":
      message =
        "The agent's previous session could not resume. Choose Start fresh to open a new session.";
      break;
    case "process-spawn":
      message =
        "Substrate could not launch the agent software on its home desktop. Check that it is installed and allowed to run, then retry. Contact support if this happens again.";
      break;
    case "process-exit":
    case "process-write":
      message =
        "The agent software stopped while starting. Reopen Substrate on its home desktop, then retry. Contact support if this happens again.";
      break;
    default:
      message =
        "The agent could not start on its home desktop. Retry once. Contact support if it fails again and include the error code.";
  }
  return `${message} Error code: ${safeCode}.`;
}

const outageBackoffBaseMs = 5_000;
const outageBackoffMaxMs = 5 * 60_000;

/** Exponential outage backoff from 5s, capped at 5 minutes, floored by the server's retry-after. */
export function retryDelayMs(attempts: number, retryAfterSeconds: number): number {
  const backoffMs =
    attempts <= 0
      ? 0
      : Math.min(outageBackoffBaseMs * 2 ** (Math.min(attempts, 7) - 1), outageBackoffMaxMs);
  return Math.max(backoffMs, retryAfterSeconds * 1000);
}
