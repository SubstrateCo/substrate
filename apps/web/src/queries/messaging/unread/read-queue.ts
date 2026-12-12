import { Effect, Queue } from "effect";

/** One FIFO per pane. A started read must settle before the socket releases its lease. */
export function createReadQueue(isOpen: () => boolean) {
  const pending = Effect.runSync(Queue.unbounded<Effect.Effect<void>>());
  let running = false;
  const drain = Effect.gen(function* () {
    while (Queue.sizeUnsafe(pending)) {
      const next = yield* Queue.take(pending);
      yield* next;
    }
    running = false;
  });

  return <A>(operation: "read" | "hold" | "release", run: () => Promise<A> | void) => {
    const done = Promise.withResolvers<void>();
    const task = Effect.tryPromise({
      try: async () => {
        if (operation !== "release" && !isOpen()) {
          if (operation === "read") throw new Error("Workspace closed");
          return;
        }
        await run();
      },
      catch: (cause) => ({ _tag: "ReadOperationFailed" as const, cause }),
    }).pipe(
      Effect.match({
        onSuccess: () => done.resolve(),
        onFailure: ({ cause }) => done.reject(cause),
      }),
    );
    Queue.offerUnsafe(pending, task);
    if (!running) {
      running = true;
      Effect.runFork(drain);
    }
    return done.promise;
  };
}
