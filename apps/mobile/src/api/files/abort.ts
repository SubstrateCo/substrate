/**
 * Stops work after an abort. React Native's `AbortSignal` has no `throwIfAborted()`, so file
 * transfers check `aborted` themselves.
 */
export function throwIfAborted(signal: Pick<AbortSignal, "aborted" | "reason"> | undefined) {
  if (!signal?.aborted) return;
  if (signal.reason instanceof Error) throw signal.reason;
  const error = new Error("The operation was aborted.");
  error.name = "AbortError";
  throw error;
}
