import type { DictationStatus } from "@substrate/contracts/desktop/dictation-ipc";

import { createDictationService } from "./service.ts";
import { expect, jest, test } from "bun:test";

function fixture() {
  let installed = true;
  let preference: boolean | undefined;
  let status: DictationStatus | undefined;
  const cancelled: number[] = [];
  const client = {
    ready: async () => {},
    start: async () => ({ id: 7, ownerToken: "owner" }),
    finish: async () => "Hello",
    cancel: async (recording: { id: number }) => {
      cancelled.push(recording.id);
    },
    heartbeat: async () => {},
  };
  const service = createDictationService({
    installed: async () => installed,
    connect: async () => client,
    preference: () => preference,
    savePreference: (value) => {
      preference = value;
    },
    changed: (value) => {
      status = value;
    },
  });
  return {
    service,
    client,
    cancelled,
    status: () => status,
    installed: (value: boolean) => {
      installed = value;
    },
  };
}

test("availability supplies the default; an explicit opt-out survives installation changes", async () => {
  const f = fixture();
  f.installed(false);
  expect((await f.service.get()).enabled).toBe(false);
  f.installed(true);
  expect((await f.service.get()).enabled).toBe(true);
  await f.service.setEnabled(false);
  f.installed(false);
  await f.service.get();
  f.installed(true);
  expect((await f.service.get()).enabled).toBe(false);
  expect(await f.service.start("off").catch((error: Error) => error.message)).toContain("off");
});

test("one editor cannot stop another editor's recording", async () => {
  const f = fixture();
  try {
    await f.service.start("message");
    expect(await f.service.start("thread").catch((error: Error) => error.message)).toContain(
      "already",
    );
    await f.service.cancel("thread");
    expect(f.status()?.operation).toBe("message");
    expect(f.cancelled).toEqual([]);
    expect(await f.service.finish("message")).toBe("Hello");
    expect(f.status()?.phase).toBe("idle");
  } finally {
    await f.service.cancel();
  }
});

test("cancel during startup releases the recording when Hex eventually returns", async () => {
  const f = fixture();
  const started = Promise.withResolvers<void>();
  const response = Promise.withResolvers<{ id: number; ownerToken: string }>();
  f.client.start = () => {
    started.resolve();
    return response.promise;
  };
  const start = f.service.start("message");
  await started.promise;
  await f.service.cancel("message");
  response.resolve({ id: 9, ownerToken: "owner" });
  await start;
  expect(f.cancelled).toEqual([9]);
  expect(f.status()?.phase).toBe("idle");
});

test("disabling dictation discards a transcript already in flight", async () => {
  const f = fixture();
  const response = Promise.withResolvers<string>();
  f.client.finish = () => response.promise;
  await f.service.start("message");
  const finish = f.service.finish("message");
  const rejected = finish.catch((error: Error) => error.message);
  await f.service.setEnabled(false);
  response.resolve("Do not insert");
  expect(await rejected).toContain("cancelled");
  expect(f.cancelled).toEqual([7]);
  expect(f.status()?.enabled).toBe(false);
});

test("a heartbeat rejected after finish consumes the lease does not discard the transcript", async () => {
  const f = fixture();
  const renewing = Promise.withResolvers<void>();
  const heartbeat = Promise.withResolvers<void>();
  const transcript = Promise.withResolvers<string>();
  f.client.heartbeat = () => {
    renewing.resolve();
    return heartbeat.promise;
  };
  f.client.finish = () => transcript.promise;
  // The lease renews every 3 s; fake timers run the first renewal at once.
  jest.useFakeTimers();
  try {
    await f.service.start("message");
    jest.advanceTimersByTime(3_000);
    await renewing.promise;
    const finish = f.service.finish("message");
    heartbeat.reject(new Error("dictation-not-active"));
    await new Promise((resolve) => setImmediate(resolve));
    expect(f.status()?.phase).toBe("transcribing");
    transcript.resolve("Keep this transcript.");
    expect(await finish).toBe("Keep this transcript.");
    expect(f.cancelled).toEqual([]);
  } finally {
    await f.service.cancel();
    jest.useRealTimers();
  }
});
