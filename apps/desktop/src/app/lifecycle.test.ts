import { createLifecycle, drainShutdown, settleWithin } from "./lifecycle.ts";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";

test("shutdown shares the daemon drain and keeps realtime until it finishes", async () => {
  const gate = Promise.withResolvers<void>();
  const calls: string[] = [];
  const lifecycle = createLifecycle({
    stopDaemon: async () => {
      calls.push("work");
      await gate.promise;
    },
    disconnectRealtime: () => {
      calls.push("realtime");
    },
  });
  const first = lifecycle.shutdown();
  const second = lifecycle.shutdown();
  expect(first).toBe(second);
  expect(calls).toEqual(["work"]);
  gate.resolve();
  await first;
  expect(calls).toEqual(["work", "realtime"]);
});

test("shutdown disconnects realtime even if the daemon fails", async () => {
  let disposed = false;
  const lifecycle = createLifecycle({
    stopDaemon: async () => {
      throw new Error("closed");
    },
    disconnectRealtime: () => {
      disposed = true;
    },
  });
  await rejects(lifecycle.shutdown(), /closed/);
  expect(disposed).toBe(true);
});

test("a failed cleanup cannot let quit race ahead of the remaining services", async () => {
  const gate = Promise.withResolvers<void>();
  const reported = Promise.withResolvers<void>();
  let settled = false;
  const shutdown = drainShutdown(
    [
      () => {
        throw new Error("dictation failed");
      },
      () => gate.promise,
    ],
    () => reported.resolve(),
  ).then(() => {
    settled = true;
  });
  await reported.promise;
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(settled).toBe(false);
  gate.resolve();
  await shutdown;
  expect(settled).toBe(true);
});

test("a quit stops waiting for a shutdown that does not finish by the deadline", async () => {
  const hung = new Promise<void>(() => {});
  expect(await settleWithin(hung, 20)).toBe("timed-out");
});

test("a quit reports a shutdown that finishes or fails before the deadline", async () => {
  expect(await settleWithin(Promise.resolve(), 1_000)).toBe("settled");
  expect(await settleWithin(Promise.reject(new Error("closed")), 1_000)).toBe("settled");
});
