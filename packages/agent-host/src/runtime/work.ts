import { Effect, Fiber, Schema, Scope, Exit } from "effect";

export class RuntimeWorkError extends Schema.TaggedError<
  RuntimeWorkError,
  { readonly brand: unique symbol }
>()("RuntimeWorkError", { cause: Schema.Defect() }) {}

/** Promise-backed work must drain: fiber interruption cannot cancel a store write. */
export function createRuntimeWork(log: (message: string) => void) {
  const scope = Scope.makeUnsafe();
  let closing: Promise<void> | undefined;
  return {
    run(task: () => Promise<void>, failure: string): Promise<void> {
      if (closing) return Promise.resolve();
      return Effect.runPromise(
        Effect.tryPromise({
          try: task,
          catch: (cause) => new RuntimeWorkError({ cause }),
        }).pipe(
          Effect.catch(() => Effect.sync(() => log(failure))),
          Effect.forkIn(scope, { startImmediately: true, uninterruptible: true }),
          Effect.flatMap(Fiber.join),
        ),
      );
    },
    close() {
      return (closing ??= Effect.runPromise(Scope.close(scope, Exit.void)));
    },
  };
}

export type RuntimeWork = ReturnType<typeof createRuntimeWork>;
