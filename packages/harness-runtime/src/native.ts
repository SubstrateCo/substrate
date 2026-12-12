import type { HarnessError } from "./errors.ts";
import { Cause, Effect, Exit, Result, Schema } from "effect";

export class NativeLifecycleError extends Schema.TaggedError<
  NativeLifecycleError,
  { readonly brand: unique symbol }
>()("NativeLifecycleError", { cause: Schema.Defect() }) {}

export function nativeCall<A>(run: (signal: AbortSignal) => PromiseLike<A>) {
  return Effect.tryPromise({ try: run, catch: (cause) => new NativeLifecycleError({ cause }) });
}

/** Attempt every close, even when another resource fails to close. */
export function closeFailures<A>(tasks: Iterable<() => Promise<A>>) {
  return Effect.forEach(tasks, (task) => Effect.result(nativeCall(task)), {
    concurrency: "unbounded",
  }).pipe(
    Effect.map((results) =>
      results.flatMap((result) => (Result.isFailure(result) ? [result.failure] : [])),
    ),
  );
}

/** Preserve adapter errors at the existing Promise boundary. */
export async function runLifecycle<A>(
  program: Effect.Effect<A, NativeLifecycleError | HarnessError>,
  signal?: AbortSignal,
): Promise<A> {
  const exit = await Effect.runPromiseExit(program, { signal });
  if (Exit.isSuccess(exit)) return exit.value;
  const error = Cause.squash(exit.cause);
  throw error instanceof NativeLifecycleError ? error.cause : error;
}
