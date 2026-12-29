import { WakeLoopStart } from "../shared/wake-loop";
import { Cause, Deferred, Effect, Latch, Scope } from "effect";

interface ServerScopes {
  requests: Scope.Scope;
  workers: Scope.Scope;
  outbox: Scope.Scope;
  clients: Scope.Scope;
}

type ShutdownSignal = "SIGINT" | "SIGTERM";
interface ShutdownSignals {
  on(signal: ShutdownSignal, listener: () => void): void;
  removeListener(signal: ShutdownSignal, listener: () => void): void;
}

export const runServer = Effect.fn("runServer")(function* <E>(
  start: (scopes: ServerScopes) => Effect.Effect<void, E>,
  options: {
    signals?: ShutdownSignals;
    reportFailure: (phase: keyof ServerScopes, cause: Cause.Cause<unknown>) => void;
  },
) {
  const signals = options.signals ?? process;
  const shutdown = yield* Deferred.make<void>();
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      const stop = () => {
        Deferred.doneUnsafe(shutdown, Effect.void);
      };
      signals.on("SIGINT", stop);
      signals.on("SIGTERM", stop);
      return stop;
    }),
    (stop) =>
      Effect.sync(() => {
        signals.removeListener("SIGINT", stop);
        signals.removeListener("SIGTERM", stop);
      }),
  );
  const scopes = {
    requests: yield* Scope.make(),
    workers: yield* Scope.make(),
    outbox: yield* Scope.make(),
    clients: yield* Scope.make(),
  };
  yield* Effect.addFinalizer((exit) =>
    Effect.gen(function* () {
      // Producers must stop before the outbox drains, and clients must remain open for both.
      for (const phase of ["requests", "workers", "outbox", "clients"] as const) {
        yield* Scope.close(scopes[phase], exit).pipe(
          Effect.catchCause((cause) => Effect.sync(() => options.reportFailure(phase, cause))),
        );
      }
    }),
  );
  const ready = yield* Latch.make();
  yield* Effect.raceFirst(
    Deferred.await(shutdown),
    Effect.suspend(() => start(scopes)).pipe(
      Effect.provideService(WakeLoopStart, ready.await),
      Effect.andThen(Latch.open(ready)),
      Effect.andThen(Effect.never),
    ),
  );
}, Effect.scoped);
