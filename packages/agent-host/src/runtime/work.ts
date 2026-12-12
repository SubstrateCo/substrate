import { isAgentWorkFailure, type AgentWorkFailure } from "./failures.ts";
import { Cause, Clock, Effect, Fiber, Schema, Scope, Exit, Semaphore } from "effect";

export class RuntimeWorkError extends Schema.TaggedError<
  RuntimeWorkError,
  { readonly brand: unique symbol }
>()("RuntimeWorkError", { cause: Schema.Defect() }) {}

export type RuntimeTask<A> = Effect.Effect<A, RuntimeWorkError | AgentWorkFailure>;

/** Public Promise callers receive the original store or transport failure. */
export async function runRuntime<A>(task: RuntimeTask<A>): Promise<A> {
  const exit = await Effect.runPromiseExit(task);
  if (Exit.isSuccess(exit)) return exit.value;
  const error = Cause.squash(exit.cause);
  throw error instanceof RuntimeWorkError ? error.cause : error;
}

export function runtimeCall<A>(task: () => Promise<A>) {
  return Effect.tryPromise({
    try: task,
    // Typed agent-work failures keep their code; only unknown causes become defects.
    catch: (cause) => (isAgentWorkFailure(cause) ? cause : new RuntimeWorkError({ cause })),
  });
}

/** Promise-backed work must drain: fiber interruption cannot cancel a store write. */
export function createRuntimeWork(log: (message: string) => void, clock?: Clock.Clock) {
  const scope = Scope.makeUnsafe();
  let accepting = true;
  let closing: Promise<void> | undefined;

  function fork<A, E>(task: Effect.Effect<A, E>, failure: string) {
    if (!accepting) return;
    const handled = task.pipe(
      Effect.asVoid,
      Effect.catchCause(() => Effect.sync(() => log(failure))),
    );
    return Effect.runSync(
      (clock ? Effect.provideService(handled, Clock.Clock, clock) : handled).pipe(
        Effect.forkIn(scope, { startImmediately: true, uninterruptible: true }),
      ),
    );
  }

  return {
    fork,
    run<A, E>(task: Effect.Effect<A, E>, failure: string): Promise<void> {
      const fiber = fork(task, failure);
      return fiber ? Effect.runPromise(Fiber.join(fiber)) : Promise.resolve();
    },
    serial() {
      const permit = Semaphore.makeUnsafe(1);
      let last: Fiber.Fiber<void> | undefined;
      return {
        run<A, E>(task: Effect.Effect<A, E>, failure: string) {
          last = fork(permit.withPermit(task), failure) ?? last;
        },
        drain: Effect.suspend(() => (last ? Fiber.join(last) : Effect.void)),
      };
    },
    close: Effect.promise(() => {
      accepting = false;
      return (closing ??= Effect.runPromise(Scope.close(scope, Exit.void)));
    }),
  };
}

export type RuntimeWork = ReturnType<typeof createRuntimeWork>;
export type RuntimeLane = ReturnType<RuntimeWork["serial"]>;
