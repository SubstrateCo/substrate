import type { HarnessError } from "./errors.ts";
import { Cause, Effect, Exit, Schema } from "effect";

export class NativeLifecycleError extends Schema.TaggedError<
  NativeLifecycleError,
  { readonly brand: unique symbol }
>()("NativeLifecycleError", { cause: Schema.Defect() }) {}

// oxlint-disable-next-line deslop/no-unknown-parameters, deslop/no-unknown-returns -- Native code can throw any value. Preserve it for the caller's error classifier.
export function unwrapNativeError(error: unknown): unknown {
  return error instanceof NativeLifecycleError ? error.cause : error;
}

export function nativeCall<A>(run: (signal: AbortSignal) => PromiseLike<A>) {
  return Effect.tryPromise({ try: run, catch: (cause) => new NativeLifecycleError({ cause }) });
}

export type Lifecycle<A> = Effect.Effect<A, NativeLifecycleError | HarnessError>;

/** Attempt all releases, including those following a defective finalizer. */
export function closeFailures(tasks: Iterable<Lifecycle<unknown>>) {
  return Effect.forEach(tasks, (task) => Effect.exit(task), { concurrency: "unbounded" }).pipe(
    Effect.map((exits) =>
      exits.flatMap((exit) => {
        if (Exit.isSuccess(exit)) return [];
        const cause = Cause.squash(exit.cause);
        return [
          cause instanceof NativeLifecycleError ? cause : new NativeLifecycleError({ cause }),
        ];
      }),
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
  throw unwrapNativeError(Cause.squash(exit.cause));
}
