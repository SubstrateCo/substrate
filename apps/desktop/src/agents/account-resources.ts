import { createTranscriptRetention, type AgentWorkRuntime } from "@substrate/agent-host";
import type { AgentWorkStore } from "@substrate/client-storage/agent-work";

import { Clock, Effect, Schema, Scope } from "effect";

class AccountResourceError extends Schema.TaggedError<
  AccountResourceError,
  { readonly brand: unique symbol }
>()("AccountResourceError", { cause: Schema.Defect() }) {}

export function accountCall<A>(task: () => Promise<A>) {
  return Effect.tryPromise({
    try: task,
    catch: (cause) => new AccountResourceError({ cause }),
  });
}

export function stopRuntime(runtime: AgentWorkRuntime, log: (message: string) => void) {
  return accountCall(() => runtime.shutdown()).pipe(
    Effect.catch(() => Effect.sync(() => log("Agent work could not stop cleanly."))),
  );
}

/** The device heartbeat renews the leases of every organization on this installation. */
const heartbeatMs = 60_000;

export const createAccountResources = Effect.fn("desktopAgentWork.accountResources")(
  function* (options: {
    openStore: () => Promise<AgentWorkStore>;
    resetConnections?: () => Promise<void>;
    heartbeat: () => Promise<void>;
    log: (message: string) => void;
  }) {
    const runSync = Effect.runSyncWith(yield* Effect.context());
    const clock = yield* Clock.Clock;
    const store = yield* Effect.acquireRelease(accountCall(options.openStore), (store) =>
      Effect.sync(() => store.close()),
    );
    const runtimes = yield* Effect.acquireRelease(
      Effect.sync(() => new Map<string, AgentWorkRuntime>()),
      (runtimes) =>
        Effect.forEach(runtimes.values(), (runtime) => stopRuntime(runtime, options.log), {
          concurrency: "unbounded",
          discard: true,
        }).pipe(Effect.ensuring(Effect.sync(() => runtimes.clear()))),
    );
    const resetConnections = options.resetConnections;
    if (resetConnections) yield* Effect.addFinalizer(() => Effect.promise(resetConnections));
    const accountScope = yield* Effect.scope;
    // Stop timers first, drain in-flight work next, then stop runtimes and close their store.
    const work = yield* Scope.fork(accountScope, "parallel");
    const timers = yield* Scope.fork(accountScope, "parallel");
    const schedule = (task: Effect.Effect<void>) =>
      runSync(task.pipe(Effect.forkIn(timers, { startImmediately: true })));
    const later = (callback: () => void, milliseconds: number) => {
      const fiber = schedule(Effect.delay(Effect.sync(callback), milliseconds));
      return () => fiber.interruptUnsafe();
    };
    const every = (callback: () => void, milliseconds: number) => {
      const fiber = schedule(Effect.forever(Effect.delay(Effect.sync(callback), milliseconds)));
      return () => fiber.interruptUnsafe();
    };

    yield* Effect.gen(function* () {
      yield* Effect.sleep(heartbeatMs);
      if (runtimes.size)
        yield* accountCall(options.heartbeat).pipe(
          Effect.catch(() => Effect.sync(() => options.log("Could not reach the server."))),
          Effect.uninterruptible,
        );
    }).pipe(Effect.forever, Effect.forkIn(timers, { startImmediately: true }));
    const retention = yield* Effect.acquireRelease(
      Effect.sync(() =>
        createTranscriptRetention({
          store: {
            events: {
              pruneFinished: (...args) => {
                const pending = store.events.pruneFinished(...args);
                runSync(
                  accountCall(() => pending).pipe(
                    Effect.ignore,
                    // SQLite work cannot be cancelled: keep the store open until it settles.
                    Effect.uninterruptible,
                    Effect.forkIn(work, { startImmediately: true }),
                  ),
                );
                return pending;
              },
            },
          },
          later,
          now: () => clock.currentTimeMillisUnsafe(),
          liveTurnIds: () => [...runtimes.values()].flatMap((runtime) => runtime.liveTurnIds()),
          log: options.log,
        }),
      ),
      (retention) => Effect.sync(() => retention.stop()),
    );

    return { store, runtimes, every, later, startRetention: () => void retention.start() };
  },
);
