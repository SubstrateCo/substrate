import { createPeerWorker } from "./peer-worker";
import { expect, mock, test } from "bun:test";
import { Effect } from "effect";

test("a running command leaves 63 slots and overflow fails immediately", async () => {
  const started = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const fail = mock(() => {});
  const worker = createPeerWorker(fail, Effect.void);
  const running = worker.enqueue(
    Effect.promise(() => {
      started.resolve();
      return resume.promise;
    }),
  );
  await started.promise;
  const executed: number[] = [];
  const record = (id: number) =>
    Effect.sync(() => {
      executed.push(id);
    });
  const queued = Array.from({ length: 63 }, (_, i) => worker.enqueue(record(i)));
  expect(fail).not.toHaveBeenCalled();
  const overflow = worker.enqueue(record(-1));
  expect(fail).toHaveBeenCalledTimes(1);
  await overflow;
  expect(executed).toEqual([]);
  resume.resolve();
  await Promise.all([running, ...queued]);
  await worker.enqueue(record(63));
  await worker.close();
  expect(executed).toEqual(Array.from({ length: 64 }, (_, i) => i));
});

test("a failed command settles and the worker continues with the next command", async () => {
  const fail = mock(() => {});
  const next = mock(() => {});
  const worker = createPeerWorker(fail, Effect.void);
  const failed = worker.enqueue(Effect.die("command failed"));
  await Promise.all([failed, worker.enqueue(Effect.sync(next))]);
  await worker.close();
  expect(fail).toHaveBeenCalledTimes(1);
  expect(next).toHaveBeenCalledTimes(1);
});

test("close settles running and queued work and all callers wait for release", async () => {
  const started = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  const release = mock(() => finish.promise);
  const fail = mock(() => {});
  const worker = createPeerWorker(fail, Effect.promise(release));
  const running = worker.enqueue(Effect.andThen(Effect.sync(started.resolve), Effect.never));
  await started.promise;
  const skipped = mock(() => {});
  const queued = worker.enqueue(Effect.sync(skipped));
  const closing = worker.close();
  const closed = mock(() => {});
  const second = worker.close().then(closed);
  await Promise.all([running, queued, worker.enqueue(Effect.sync(skipped))]);
  expect(closed).not.toHaveBeenCalled();
  finish.resolve();
  await Promise.all([closing, second]);
  expect(release).toHaveBeenCalledTimes(1);
  expect(skipped).not.toHaveBeenCalled();
  expect(fail).not.toHaveBeenCalled();
});
