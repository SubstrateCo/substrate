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
  const errorType = z.instanceof(Error);
  const seen = new Set<Error>();
  let remaining = 32;
  let text = "";
  const append = (part: string) => {
    text += part
      .replace(/([a-z][a-z0-9+.-]*:\/\/)[^@\s/]+@/gi, "$1[redacted]@")
      .replace(/\bBearer\s+\S+/gi, "Bearer [redacted]")
      .replace(
        /((?:token|password|secret|access|refresh)[\w-]*["']?\s*[:=]\s*["']?)[^"'\s,;}]+/gi,
        "$1[redacted]",
      )
      .slice(0, 4000 - text.length);
  };
  // Each nested cause is another arbitrary thrown value at this catch boundary.
  // oxlint-disable-next-line deslop/no-unknown-parameters
  const visit = (value: unknown, depth: number): void => {
    if (text.length === 4000) return;
    if (remaining === 0) {
      append("[diagnostic limit]");
      return;
    }
    remaining--;
    if (depth === 8) {
      append("[diagnostic limit]");
      return;
    }
    try {
      const parsed = errorType.safeParse(value);
      if (!parsed.success) {
        append(String(value));
        return;
      }
      const failure = parsed.data;
      if (seen.has(failure)) {
        append("[cycle]");
        return;
      }
      seen.add(failure);
      append(
        `${failure.name}${"code" in failure ? ` [${String(failure.code)}]` : ""}: ${failure.message}`,
      );
      if (text.length === 4000) return;
      if (failure instanceof AggregateError) {
        const children = failure.errors;
        if (!Array.isArray(children)) {
          append("; [unavailable diagnostic]");
          return;
        }
        let index = 0;
        while (index < children.length && remaining > 0 && text.length < 4000) {
          append("; ");
          visit(children[index++], depth + 1);
        }
        if (index < children.length) append("; [diagnostic limit]");
      } else {
        const cause = failure.cause;
        if (cause !== undefined) {
          append("; caused by ");
          visit(cause, depth + 1);
        }
      }
    } catch {
      // Coercion, proxies and native error-property getters can themselves throw.
      append("; [unavailable diagnostic]");
    }
  };
  visit(error, 0);
  return text;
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
