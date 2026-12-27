import { readFile } from "node:fs/promises";

/** Keep collecting after an append fails, but never grade the transcript as complete. */
export function transcriptWriter<T>(append: (event: T) => Promise<unknown>) {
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

export function diagnostic(error: unknown): string {
  const text =
    error instanceof AggregateError
      ? `${error.message}: ${error.errors.map(diagnostic).join("; ")}`
      : error instanceof Error
        ? `${error.name}${"code" in error ? ` [${String(error.code)}]` : ""}: ${error.message}${error.cause ? `; caused by ${diagnostic(error.cause)}` : ""}`
        : String(error);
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
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return "";
    throw error;
  }
}

/** Only an ordinary nonzero child exit is an agent regression, not a harness failure. */
export function regressionFailure(error: unknown): void {
  if (
    error &&
    typeof error === "object" &&
    "status" in error &&
    typeof error.status === "number" &&
    error.status !== 0 &&
    !("code" in error && error.code) &&
    !("signal" in error && error.signal)
  )
    return;
  throw error;
}
