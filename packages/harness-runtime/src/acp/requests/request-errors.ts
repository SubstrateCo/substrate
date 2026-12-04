import { HarnessError } from "../../errors.ts";
import { acpAuthRequired } from "../api.ts";
import { z } from "zod";

const errorWithCode = z.object({ code: z.number() });

/** SDK dist/core/jsonrpc.d.ts: RequestError.unsupportedProtocolVersion lists data.supported. */
export const unsupportedVersion = z.object({
  code: z.literal(-32022),
  data: z.object({ supported: z.array(z.int()) }).catch({ supported: [] }),
});

// oxlint-disable-next-line deslop/no-unknown-parameters -- This boundary parses caught exceptions and JSON-RPC error payloads.
export function requestError(error: unknown, message: string): HarnessError {
  if (error instanceof HarnessError) return error;
  // auth_required in both SDK versions' schema/types.gen.d.ts ErrorCode.
  if (errorWithCode.safeParse(error).data?.code === -32000)
    return new HarnessError(acpAuthRequired, "Sign in to the agent first.", { cause: error });
  return new HarnessError("native-request", message, { cause: error });
}

export async function native<T>(run: () => Promise<T>, closed?: AbortSignal): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (closed?.aborted)
      throw new HarnessError("disconnected", "The ACP connection closed.", { cause: error });
    const message = error instanceof Error ? error.message : "ACP request failed.";
    throw requestError(error, message);
  }
}
