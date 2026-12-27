import { readFile } from "node:fs/promises";
import { z } from "zod";

/** Keep collecting after an append fails, but never grade the transcript as complete. */
export function transcriptWriter<T>(append: (event: T) => Promise<void>) {
  let pending = Promise.resolve();
  const errors: unknown[] = [];
  return {
    append(event: T) {
      pending = pending.then(async () => {
        try {
          await append(event);
        } catch (error) {
          errors.push(error);
        }
      });
    },
    async flush() {
      await pending;
      if (errors.length)
        throw new AggregateError(errors, "Transcript append failed; evidence is incomplete");
    },
  };
}

// A catch boundary must accept arbitrary thrown values, including nested native causes.
// oxlint-disable-next-line deslop/no-unknown-parameters
export function diagnostic(error: unknown): string {
  const parsed = z.instanceof(Error).safeParse(error);
  let text = String(error);
  if (parsed.success) {
    const failure = parsed.data;
    text = `${failure.name}${"code" in failure ? ` [${String(failure.code)}]` : ""}: ${failure.message}`;
    if (failure instanceof AggregateError) text += `: ${failure.errors.map(diagnostic).join("; ")}`;
    else if (failure.cause) text += `; caused by ${diagnostic(failure.cause)}`;
  }
  return text
    .replace(/([a-z][a-z0-9+.-]*:\/\/)[^@\s/]+@/gi, "$1[redacted]@")
    .replace(/\bBearer\s+\S+/gi, "Bearer [redacted]")
    .replace(
      /((?:token|password|secret|access|refresh)[\w-]*["']?\s*[:=]\s*["']?)[^"'\s,;}]+/gi,
      "$1[redacted]",
    )
    .slice(0, 4000);
}

/** An absent proof is expected; an unreadable proof is a harness failure. */
export async function optionalEvidence(path: string): Promise<string> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    const parsed = z.object({ code: z.string() }).safeParse(error);
    if (parsed.success && parsed.data.code === "ENOENT") return "";
    throw error;
  }
}

/** Only an ordinary nonzero child exit is an agent regression, not a harness failure. */
// Native process exceptions enter here; only a parsed ordinary exit is downgraded.
// oxlint-disable-next-line deslop/no-unknown-parameters
export function regressionFailure(error: unknown): void {
  const parsed = z
    .object({
      status: z.number().nullable(),
      code: z.string().optional(),
      signal: z.string().nullable().optional(),
    })
    .safeParse(error);
  if (!parsed.success) throw error;
  const failure = parsed.data;
  const ordinaryExit = failure.status !== null && failure.status !== 0;
  if (ordinaryExit && !failure.code && !failure.signal) return;
  throw error;
}
