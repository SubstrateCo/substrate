import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { superviseDeviceChild } from "./owned-process.ts";
import { afterEach, expect, test, vi } from "bun:test";
import { rejects } from "node:assert/strict";
import { EventEmitter } from "node:events";

const runtime = {
  deviceId: "de90ea5a-39a5-4f48-a06e-908da7d83502",
  endpoint: "http://127.0.0.1:43121",
  bootstrapToken: "x".repeat(43),
};

class Child extends EventEmitter {
  kills: (NodeJS.Signals | number | undefined)[] = [];
  exitOnKill = true;
  detached = false;
  unref() {
    this.detached = true;
  }
  kill(signal?: NodeJS.Signals | number) {
    this.kills.push(signal);
    if (this.exitOnKill || signal === "SIGKILL") this.emit("exit", 0);
    return true;
  }
}

afterEach(() => vi.useRealTimers());

test("a stalled discovery cannot keep an owned child starting for longer than 20 seconds", async () => {
  vi.useFakeTimers();
  const child = new Child();
  const pending = Promise.withResolvers<null>();
  const device = superviseDeviceChild(child, {
    bootstrapToken: runtime.bootstrapToken,
    discover: () => pending.promise,
    closePreview: async () => {},
  });
  try {
    await advanceTimersAsync(20_000, 1000);
    expect(device.alive()).toBe(false);
    await rejects(device.runtime);
  } finally {
    pending.resolve(null);
    await device.stop();
  }
});

test("stopping a starting child cancels discovery without waiting for readiness", async () => {
  const child = new Child();
  const discovered = Promise.withResolvers<void>();
  const pending = Promise.withResolvers<null>();
  let closed = 0;
  const device = superviseDeviceChild(child, {
    bootstrapToken: runtime.bootstrapToken,
    discover: () => {
      discovered.resolve();
      return pending.promise;
    },
    closePreview: async () => {
      closed++;
    },
  });
  await discovered.promise;
  await device.stop();
  await rejects(device.runtime);
  expect(child.kills).toEqual([undefined]);
  expect(device.alive()).toBe(false);
  expect(closed).toBe(1);
  pending.resolve(null);
});

test("a spawn error rejects readiness and closes preview without retrying", async () => {
  const child = new Child();
  let discoveries = 0;
  let closed = 0;
  const device = superviseDeviceChild(child, {
    bootstrapToken: runtime.bootstrapToken,
    discover: async () => {
      discoveries++;
      return null;
    },
    closePreview: async () => {
      closed++;
    },
  });
  child.emit("error", new Error("ENOENT"));
  await rejects(device.runtime);
  await device.stop();
  expect(discoveries).toBeLessThanOrEqual(1);
  expect(child.kills).toEqual([]);
  expect(closed).toBe(1);
});

test("startup does not claim or shut down a different discovered daemon", async () => {
  vi.useFakeTimers();
  const child = new Child();
  let requests = 0;
  const device = superviseDeviceChild(child, {
    bootstrapToken: runtime.bootstrapToken,
    discover: async () => ({ ...runtime, bootstrapToken: "different-daemon-token" }),
    closePreview: async () => {},
    request: async () => {
      requests++;
      return { ok: false };
    },
  });
  await advanceTimersAsync();
  await device.stop();
  await rejects(device.runtime);
  expect(requests).toBe(0);
  expect(child.kills).toEqual([undefined]);
});

test("ready child shutdown authenticates once and concurrent stops share cleanup", async () => {
  const child = new Child();
  const requests: { url: string; body: BodyInit | null | undefined }[] = [];
  let closed = 0;
  const device = superviseDeviceChild(child, {
    bootstrapToken: runtime.bootstrapToken,
    discover: async () => runtime,
    closePreview: async () => {
      closed++;
    },
    request: async (url, init) => {
      requests.push({ url, body: init.body });
      child.emit("exit", 0);
      return { ok: true };
    },
  });
  await device.runtime;
  await Promise.all([device.stop(), device.stop()]);
  expect(requests).toEqual([
    {
      url: `${runtime.endpoint}/v1/local/shutdown`,
      body: JSON.stringify({ token: runtime.bootstrapToken }),
    },
  ]);
  expect(child.kills).toEqual([]);
  expect(closed).toBe(1);
});

test("an unresponsive owned child is killed before the shell shutdown deadline", async () => {
  vi.useFakeTimers();
  const child = new Child();
  child.exitOnKill = false;
  const requested = Promise.withResolvers<void>();
  const device = superviseDeviceChild(child, {
    bootstrapToken: runtime.bootstrapToken,
    discover: async () => runtime,
    closePreview: async () => {},
    request: async () => {
      requested.resolve();
      return { ok: true };
    },
  });
  await device.runtime;
  const stopped = device.stop();
  await requested.promise;
  await advanceTimersAsync(4000);
  await stopped;
  expect(child.kills).toEqual(["SIGKILL"]);
  expect(device.alive()).toBe(false);
});

test("an exit during preview cleanup does not miss the exit event", async () => {
  const child = new Child();
  const closing = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const device = superviseDeviceChild(child, {
    bootstrapToken: runtime.bootstrapToken,
    discover: async () => runtime,
    closePreview: async () => {
      closing.resolve();
      await release.promise;
    },
  });
  await device.runtime;
  const stopped = device.stop();
  await closing.promise;
  child.emit("exit", 0);
  release.resolve();
  await stopped;
  expect(child.kills).toEqual([]);
  expect(device.alive()).toBe(false);
});

test("detach waits for authenticated capability withdrawal before closing preview", async () => {
  const child = new Child();
  const withdrawn = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let closed = false;
  const requests: string[] = [];
  const device = superviseDeviceChild(child, {
    bootstrapToken: runtime.bootstrapToken,
    discover: async () => runtime,
    closePreview: async () => {
      closed = true;
    },
    request: async (url, init) => {
      requests.push(url);
      expect(init.body).toBe(JSON.stringify({ token: runtime.bootstrapToken }));
      withdrawn.resolve();
      await release.promise;
      return { ok: true };
    },
  });
  await device.runtime;
  const detached = device.detach();
  await withdrawn.promise;
  expect(closed).toBe(false);
  expect(child.detached).toBe(false);
  release.resolve();
  await detached;
  expect(requests).toEqual([`${runtime.endpoint}/v1/local/detach`]);
  expect(closed).toBe(true);
  expect(child.detached).toBe(true);
  expect(child.kills).toEqual([]);
  child.emit("exit", 0);
});

test("failure to record a detached child stops it before it can block a later update", async () => {
  const child = new Child();
  const device = superviseDeviceChild(child, {
    bootstrapToken: runtime.bootstrapToken,
    discover: async () => runtime,
    closePreview: async () => {},
    request: async (url) => {
      if (url.endsWith("/shutdown")) child.emit("exit", 0);
      return { ok: true };
    },
    recordDetach: async () => {
      throw new Error("Cannot save ownership");
    },
  });
  await device.runtime;
  await rejects(device.detach(), /Cannot save ownership/);
  expect(child.detached).toBe(false);
  expect(device.alive()).toBe(false);
});

test("a daemon that cannot withdraw preview capability is stopped instead of detached", async () => {
  const child = new Child();
  const device = superviseDeviceChild(child, {
    bootstrapToken: runtime.bootstrapToken,
    discover: async () => runtime,
    closePreview: async () => {},
    request: async () => ({ ok: false }),
  });
  await device.runtime;
  await rejects(device.detach(), /could not detach safely/);
  expect(child.detached).toBe(false);
  expect(child.kills).toEqual([undefined]);
  expect(device.alive()).toBe(false);
});
