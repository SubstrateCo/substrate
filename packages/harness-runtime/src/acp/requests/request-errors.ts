import { isNativeDatabaseLock } from "@substrate/contracts/harness-runtime";

import { HarnessError } from "../../errors.ts";
import { unwrapNativeError, type NativeLifecycleError } from "../../native.ts";
import { acpAuthRequired } from "../api.ts";
import { z } from "zod";

const authRequiredCode = -32000;
const sessionNotFoundCode = -32002;
const unsupportedVersionCode = -32022;

const errorWithCode = z.object({ code: z.number() });
const missingSession = z.object({
  code: z.literal(sessionNotFoundCode),
  data: z.object({ sessionId: z.string() }),
});

// SDK dist/core/jsonrpc.d.ts: sessionNotFound uses -32002 with data.sessionId.
// oxlint-disable-next-line deslop/no-unknown-parameters -- Classifies caught native exceptions at the resume boundary.
export function isMissingSession(error: unknown, sessionId: string) {
  if (error instanceof HarnessError && error.code !== "native-request") return false;
  const native = error instanceof HarnessError ? error.cause : error;
  return missingSession.safeParse(native).data?.data.sessionId === sessionId;
}

/** SDK dist/core/jsonrpc.d.ts: RequestError.unsupportedProtocolVersion lists data.supported. */
export const unsupportedVersion = z.object({
  code: z.literal(unsupportedVersionCode),
  data: z.object({ supported: z.array(z.int()) }).catch({ supported: [] }),
});

// oxlint-disable-next-line deslop/no-unknown-parameters -- This boundary parses caught exceptions and JSON-RPC error payloads.
export function requestError(error: unknown, message?: string, closed?: AbortSignal): HarnessError {
  if (closed?.aborted)
    return new HarnessError("disconnected", "The ACP connection closed.", { cause: error });
  if (error instanceof HarnessError) return error;
  // auth_required in both SDK versions' schema/types.gen.d.ts ErrorCode.
  if (errorWithCode.safeParse(error).data?.code === authRequiredCode)
    return new HarnessError(acpAuthRequired, "Sign in to the agent first.", { cause: error });
  return new HarnessError(
    "native-request",
    message ?? (error instanceof Error ? error.message : "ACP request failed."),
    { cause: error },
  );
}

export function promptError({ cause }: NativeLifecycleError): HarnessError {
  return requestError(cause, cause instanceof Error ? cause.message : "ACP prompt failed.");
}

/** Only classify lock evidence while opening a native session, before any prompt. */
export function openRequestError(error: NativeLifecycleError | HarnessError) {
  const native = unwrapNativeError(error);
  if (
    native instanceof HarnessError &&
    native.code === "native-request" &&
    isNativeDatabaseLock(native.message)
  )
    return new HarnessError("native-database-locked", "The native runtime database is locked.", {
      cause: native,
    });
  return error;
}

export async function native<T>(run: () => Promise<T>, closed?: AbortSignal): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw requestError(error, undefined, closed);
  }
}
