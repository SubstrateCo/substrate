import type { HarnessError } from "../errors.ts";
import type { HostClock } from "./types.ts";
import { Cause, Effect, Exit, Schema } from "effect";

export class NativeLifecycleError extends Schema.TaggedError<
  NativeLifecycleError,
  { readonly brand: unique symbol }
>()("NativeLifecycleError", { cause: Schema.Defect() }) {}

/** Keeps lifecycle deadlines on the host's unref'd clock, including its test clock. */
export function hostDelay(clock: HostClock, milliseconds: number): Effect.Effect<void> {
  return Effect.callback<void>((resume) => {
    const cancel = clock.later(() => resume(Effect.void), milliseconds);
    return Effect.sync(cancel);
  });
}

/** Preserve adapter errors at the existing Promise boundary. */
export async function runLifecycle<A>(
  program: Effect.Effect<A, NativeLifecycleError | HarnessError>,
): Promise<A> {
  const exit = await Effect.runPromiseExit(program);
  if (Exit.isSuccess(exit)) return exit.value;
  const error = Cause.squash(exit.cause);
  throw error instanceof NativeLifecycleError ? error.cause : error;
}
