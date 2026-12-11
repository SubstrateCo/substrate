import { deferred } from "./test-support.ts";
import { createRuntimeWork, runtimeCall } from "./work.ts";
import { expect, test } from "bun:test";
import { Effect } from "effect";

test("closing runtime work drains accepted writes and refuses later work", async () => {
  const work = createRuntimeWork(() => {});
  const release = deferred<void>();
  const written: string[] = [];
  void work.run(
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
    await work.run(
      Effect.sync(() => written.push("late")),
      "Could not write.",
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
