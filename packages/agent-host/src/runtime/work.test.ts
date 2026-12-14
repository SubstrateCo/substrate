import { AgentWorkOutageError } from "./failures.ts";
import { deferred } from "./test-support.ts";
import { createRuntimeWork, RuntimeWorkError, runtimeCall, runRuntime } from "./work.ts";
import { expect, test } from "bun:test";
import { Cause, Effect, Exit, Option } from "effect";

test("closing runtime work drains accepted writes and refuses later work", async () => {
  const work = createRuntimeWork(() => {});
  const release = deferred<void>();
  const written: string[] = [];
  work.fork(
    runtimeCall(async () => {
      await release.promise;
      written.push("accepted");
    }),
    "Could not write.",
  );
  let closed = false;
  const closing = Effect.runPromise(work.close).then(() => {
    closed = true;
  });
  try {
    await Effect.runPromise(
      work.run(
        Effect.sync(() => written.push("late")),
        "Could not write.",
      ),
    );
    expect(closed).toBe(false);
    expect(written).toEqual([]);
  } finally {
    release.resolve();
    await closing;
  }
  expect(written).toEqual(["accepted"]);
});

test("event lanes preserve write order, recover from failure, and drain independently", async () => {
  const failures: string[] = [];
  const work = createRuntimeWork((message) => failures.push(message));
  const first = work.serial();
  const other = work.serial();
  const release = deferred<void>();
  const written: string[] = [];
  first.run(
    runtimeCall(async () => {
      await release.promise;
      written.push("first");
      throw new Error("Write failed.");
    }),
    "Could not persist the first event.",
  );
  first.run(
    Effect.sync(() => written.push("next")),
    "Could not persist the next event.",
  );
  other.run(
    Effect.sync(() => written.push("other")),
    "Could not persist another turn.",
  );
  try {
    await Effect.runPromise(other.drain);
    expect(written).toEqual(["other"]);
  } finally {
    release.resolve();
    await Effect.runPromise(work.close);
  }
  await Effect.runPromise(first.drain);
  expect(written).toEqual(["other", "first", "next"]);
  expect(failures).toEqual(["Could not persist the first event."]);
});

test("public calls preserve store errors and typed server failures", async () => {
  for (const error of [
    new Error("Write failed."),
    new AgentWorkOutageError({ code: "TIMEOUT", message: "Timed out." }),
  ]) {
    const rejected = await runRuntime(runtimeCall(() => Promise.reject(error))).catch(
      (cause: unknown) => cause,
    );
    expect(rejected).toBe(error);
  }
});

test("runtime calls keep typed agent-work failures and wrap unknown causes", async () => {
  const outage = new AgentWorkOutageError({ code: "TIMEOUT", message: "Timed out." });
  const outageExit = await Effect.runPromiseExit(
    runtimeCall(async () => {
      throw outage;
    }),
  );
  expect(Exit.isFailure(outageExit)).toBe(true);
  if (Exit.isFailure(outageExit))
    expect(Option.getOrThrow(Cause.findErrorOption(outageExit.cause))).toBe(outage);

  const unknownExit = await Effect.runPromiseExit(
    runtimeCall(async () => {
      throw new Error("Write failed.");
    }),
  );
  expect(Exit.isFailure(unknownExit)).toBe(true);
  if (Exit.isFailure(unknownExit)) {
    const failure = Option.getOrThrow(Cause.findErrorOption(unknownExit.cause));
    expect(failure).toBeInstanceOf(RuntimeWorkError);
    if (failure instanceof RuntimeWorkError) expect(failure.cause).toBeInstanceOf(Error);
  }
});
