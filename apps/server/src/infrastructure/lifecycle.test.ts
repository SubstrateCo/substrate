import { createWakeLoop } from "../shared/wake-loop";
import { runServer } from "./lifecycle";
import { expect, test } from "bun:test";
import { Cause, Deferred, Effect, Exit, Fiber, Scope } from "effect";
import { EventEmitter } from "node:events";

test("the first worker pass waits for startup to initialize its dependencies", async () => {
  const signals = new EventEmitter();
  const passes: boolean[] = [];
  await Effect.runPromise(
    runServer(
      (scopes) =>
        Effect.gen(function* () {
          let ready = false;
          yield* createWakeLoop(
            Effect.sync(() => {
              passes.push(ready);
              signals.emit("SIGTERM");
            }),
            { backstopMs: 60_000 },
          ).pipe(Effect.provideService(Scope.Scope, scopes.workers));
          yield* Effect.yieldNow;
          ready = true;
        }),
      { signals, reportFailure: () => {} },
    ),
  );
  expect(passes).toEqual([true]);
});

test("failed startup releases acquired resources, including partially started workers", async () => {
  const signals = new EventEmitter();
  const closed: string[] = [];
  let runs = 0;
  const failure = new Error("Realtime startup failed");
  const result = await Effect.runPromiseExit(
    runServer(
      (scopes) =>
        Effect.gen(function* () {
          yield* Scope.addFinalizer(
            scopes.clients,
            Effect.sync(() => closed.push("database")),
          );
          yield* Scope.addFinalizer(
            scopes.workers,
            Effect.sync(() => closed.push("realtime")),
          );
          yield* createWakeLoop(
            Effect.sync(() => {
              runs++;
            }),
            { backstopMs: 60_000 },
          ).pipe(Effect.provideService(Scope.Scope, scopes.workers));
          yield* Effect.yieldNow;
          return yield* Effect.fail(failure);
        }),
      { signals, reportFailure: () => {} },
    ),
  );
  expect(Exit.isFailure(result) ? Cause.squash(result.cause) : undefined).toBe(failure);
  expect(runs).toBe(0);
  expect(closed).toEqual(["realtime", "database"]);
  expect(signals.listenerCount("SIGINT")).toBe(0);
  expect(signals.listenerCount("SIGTERM")).toBe(0);
});

test("cleanup failures do not skip other resources or later shutdown phases", async () => {
  const signals = new EventEmitter();
  const closed: string[] = [];
  const failures: string[] = [];
  await Effect.runPromise(
    runServer(
      (scopes) =>
        Effect.gen(function* () {
          yield* Scope.addFinalizer(
            scopes.clients,
            Effect.sync(() => closed.push("database")),
          );
          yield* Scope.addFinalizer(scopes.clients, Effect.die(new Error("Client close failed")));
          yield* Scope.addFinalizer(
            scopes.outbox,
            Effect.sync(() => closed.push("outbox")),
          );
          yield* Scope.addFinalizer(scopes.workers, Effect.die(new Error("Worker stop failed")));
          yield* Scope.addFinalizer(
            scopes.requests,
            Effect.sync(() => closed.push("requests")),
          );
          signals.emit("SIGTERM");
        }),
      { signals, reportFailure: (phase) => failures.push(phase) },
    ),
  );
  expect(closed).toEqual(["requests", "outbox", "database"]);
  expect(failures).toEqual(["workers", "clients"]);
});

test("shutdown waits for workers and pending writes before closing their dependencies", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const signals = new EventEmitter();
      const ready = yield* Deferred.make<void>();
      const draining = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const closed: string[] = [];
      const server = yield* runServer(
        (scopes) =>
          Effect.gen(function* () {
            yield* Scope.addFinalizer(
              scopes.clients,
              Effect.sync(() => closed.push("database")),
            );
            yield* Scope.addFinalizer(
              scopes.outbox,
              Effect.sync(() => closed.push("flush")),
            );
            yield* Scope.addFinalizer(
              scopes.workers,
              Effect.gen(function* () {
                yield* Deferred.succeed(draining, undefined);
                yield* Deferred.await(release);
                closed.push("worker write");
              }),
            );
            yield* Scope.addFinalizer(
              scopes.requests,
              Effect.sync(() => closed.push("requests")),
            );
            yield* Deferred.succeed(ready, undefined);
          }),
        { signals, reportFailure: () => {} },
      ).pipe(Effect.forkScoped);
      yield* Deferred.await(ready);
      signals.emit("SIGTERM");
      yield* Deferred.await(draining);
      expect(closed).toEqual(["requests"]);
      signals.emit("SIGINT");
      yield* Deferred.succeed(release, undefined);
      yield* Fiber.join(server);
      expect(closed).toEqual(["requests", "worker write", "flush", "database"]);
      expect(signals.listenerCount("SIGINT")).toBe(0);
      expect(signals.listenerCount("SIGTERM")).toBe(0);
    }).pipe(Effect.scoped),
  );
});

test("a shutdown signal interrupts pending startup and rolls back acquired resources", async () => {
  const signals = new EventEmitter();
  let closed = false;
  await Effect.runPromise(
    runServer(
      (scopes) =>
        Effect.gen(function* () {
          yield* Scope.addFinalizer(
            scopes.clients,
            Effect.sync(() => {
              closed = true;
            }),
          );
          signals.emit("SIGINT");
          return yield* Effect.never;
        }),
      { signals, reportFailure: () => {} },
    ),
  );
  expect(closed).toBe(true);
});
