import { isAgentWorkFailure, type AgentWorkFailure } from "./failures.ts";
import { Cause, Clock, Effect, Fiber, FiberSet, Schema, Scope, Exit, Semaphore } from "effect";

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
  const tasks = Effect.runSync(
    FiberSet.make<void, never>().pipe(Effect.provideService(Scope.Scope, scope)),
  );
  const runner = FiberSet.runtime(tasks)();
  const launch = Effect.runSync(clock ? Effect.provideService(runner, Clock.Clock, clock) : runner);
  let accepting = true;

  function fork<A, E>(task: Effect.Effect<A, E>, failure: string) {
    if (!accepting) return;
    const handled = task.pipe(
      Effect.asVoid,
      Effect.catchCause(() => Effect.sync(() => log(failure))),
    );
    return launch(handled);
  }

  // Close admission before waiting. Closing the scope first would interrupt pending writes.
  const close = Effect.runSync(
    Effect.cached(
      Effect.gen(function* () {
        accepting = false;
        yield* FiberSet.awaitEmpty(tasks);
        yield* Scope.close(scope, Exit.void);
      }),
    ),
  );

  return {
    fork,
    run<A, E>(task: Effect.Effect<A, E>, failure: string) {
      return Effect.suspend(() => {
        const fiber = fork(task, failure);
        return fiber ? Fiber.join(fiber) : Effect.void;
      });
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
    close,
  };
}

export type RuntimeWork = ReturnType<typeof createRuntimeWork>;
export type RuntimeLane = ReturnType<RuntimeWork["serial"]>;
