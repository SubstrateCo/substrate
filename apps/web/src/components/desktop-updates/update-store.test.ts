import type { DesktopUpdateStatus } from "@substrate/contracts/desktop/updates-ipc";

import { desktopUpdatesStore } from "./update-status";
import { expect, test } from "bun:test";

const status = (state: DesktopUpdateStatus["state"]): DesktopUpdateStatus => ({
  appVersion: "1.0.0",
  install: "automatic",
  state,
});

function fakeBridge() {
  const listeners = new Set<(next: DesktopUpdateStatus) => void>();
  const reads: ((value: DesktopUpdateStatus) => void)[] = [];
  const failures: ((reason: Error) => void)[] = [];
  return {
    listeners,
    reads,
    failures,
    get: () =>
      new Promise<DesktopUpdateStatus>((resolve, reject) => {
        reads.push(resolve);
        failures.push(reject);
      }),
    onChange: (callback: (next: DesktopUpdateStatus) => void) => {
      listeners.add(callback);
      return () => listeners.delete(callback);
    },
    push: (next: DesktopUpdateStatus) => {
      for (const listener of listeners) listener(next);
    },
  };
}

test("every subscriber shares one bridge subscription and one read", async () => {
  const bridge = fakeBridge();
  const store = desktopUpdatesStore(bridge);
  const stopFirst = store.subscribe(() => {});
  const stopSecond = store.subscribe(() => {});
  expect(bridge.listeners.size).toBe(1);
  expect(bridge.reads).toHaveLength(1);
  bridge.reads[0]!(status({ status: "idle" }));
  await Promise.resolve();
  expect(store.getSnapshot()).toEqual(status({ status: "idle" }));
  stopFirst();
  expect(bridge.listeners.size).toBe(1);
  stopSecond();
  expect(bridge.listeners.size).toBe(0);
});

test("a change that arrives while the first read is in flight wins over that read", async () => {
  const bridge = fakeBridge();
  const store = desktopUpdatesStore(bridge);
  store.subscribe(() => {});
  bridge.push(status({ status: "checking" }));
  bridge.reads[0]!(status({ status: "idle" }));
  await Promise.resolve();
  expect(store.getSnapshot()).toEqual(status({ status: "checking" }));
});

test("a rejected update read can retry without overwriting newer events", async () => {
  const bridge = fakeBridge();
  const store = desktopUpdatesStore(bridge);
  store.subscribe(() => {});
  bridge.failures[0]!(new Error("IPC unavailable"));
  await Promise.resolve();
  await Promise.resolve();
  expect(store.getReadSnapshot().error).toBe(true);
  expect(store.getReadSnapshot().reading).toBe(false);
  store.retry();
  bridge.push(status({ status: "ready", version: "2.0.0" }));
  bridge.reads[1]!(status({ status: "idle" }));
  await Promise.resolve();
  expect(store.getSnapshot()).toEqual(status({ status: "ready", version: "2.0.0" }));
  expect(store.getReadSnapshot()).toEqual({ error: false, reading: false });
});

test("a late update read rejection cannot replace a pushed status or a new subscription", async () => {
  const bridge = fakeBridge();
  const store = desktopUpdatesStore(bridge);
  const stop = store.subscribe(() => {});
  stop();
  store.subscribe(() => {});
  bridge.failures[0]!(new Error("old subscription"));
  bridge.push(status({ status: "current" }));
  bridge.failures[1]!(new Error("old read"));
  await Promise.resolve();
  await Promise.resolve();
  expect(store.getReadSnapshot()).toEqual({ error: false, reading: false });
  expect(store.getSnapshot()?.state.status).toBe("current");
});
