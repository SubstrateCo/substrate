import { desktopOrigin } from "@substrate/contracts/desktop/links";

import { browserUpdates, prepareBrowserRecovery, registerServiceWorker } from "./register";
import { expect, mock, test } from "bun:test";

test("the desktop meeting origin cannot register a stale UI worker without an auth bridge", async () => {
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const previousLocation = Object.getOwnPropertyDescriptor(globalThis, "location");
  const register = mock(async () => ({ waiting: {}, addEventListener: () => {} }));
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { serviceWorker: { register, controller: {} } },
  });
  Object.defineProperty(globalThis, "location", {
    configurable: true,
    value: { origin: desktopOrigin },
  });
  try {
    registerServiceWorker();
    await Promise.resolve();
    expect(browserUpdates.getSnapshot()).toBe("idle");
    expect(register).not.toHaveBeenCalled();
  } finally {
    if (previousNavigator) Object.defineProperty(globalThis, "navigator", previousNavigator);
    else Reflect.deleteProperty(globalThis, "navigator");
    if (previousLocation) Object.defineProperty(globalThis, "location", previousLocation);
    else Reflect.deleteProperty(globalThis, "location");
  }
});

test("a first worker installation is not advertised as an update to an existing app", async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  let controller: object | null = null;
  const serviceWorker = {
    get controller() {
      return controller;
    },
    register: async () => ({ waiting: {}, addEventListener: () => {} }),
  };
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { serviceWorker } });
  try {
    registerServiceWorker();
    await Promise.resolve();
    expect(browserUpdates.getSnapshot()).toBe("idle");
    controller = {};
    registerServiceWorker();
    await Promise.resolve();
    expect(browserUpdates.getSnapshot()).toBe("ready");
  } finally {
    if (previous) Object.defineProperty(globalThis, "navigator", previous);
    else Reflect.deleteProperty(globalThis, "navigator");
  }
});

function recovery() {
  const values = new Map<string, string>();
  const prepare = mock(async () => {});
  const apply = mock(() => {});
  return {
    storage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        values.set(key, value);
      },
    },
    build: "old-renderer",
    prepare,
    apply,
    hasWaitingUpdate: () => false,
  };
}

test("keeping drafts does not activate a waiting worker or reload", async () => {
  const update = recovery();
  expect(await prepareBrowserRecovery({ ...update, confirm: async () => false })).toBe("cancelled");
  expect(update.prepare).not.toHaveBeenCalled();
  expect(update.apply).not.toHaveBeenCalled();
  expect(update.storage.getItem("substrate:recovery-build")).toBeNull();
});

test("explicit discard permits one recovery reload for a build, not a stale-build loop", async () => {
  const update = recovery();
  const request = { ...update, confirm: async () => true };
  expect(await prepareBrowserRecovery(request)).toBe("updating");
  expect(update.apply).toHaveBeenCalledTimes(1);
  expect(await prepareBrowserRecovery(request)).toBe("unavailable");
  expect(update.apply).toHaveBeenCalledTimes(1);
  expect(await prepareBrowserRecovery({ ...request, build: "new-renderer" })).toBe("updating");
  expect(update.apply).toHaveBeenCalledTimes(2);
});

test("a later waiting worker can activate after a stale fallback reload was already used", async () => {
  const update = recovery();
  let waiting = false;
  const request = {
    ...update,
    confirm: async () => true,
    hasWaitingUpdate: () => waiting,
  };
  const firstReload = await prepareBrowserRecovery(request);
  expect(firstReload).toBe("updating");
  const repeatedFallback = await prepareBrowserRecovery(request);
  expect(repeatedFallback).toBe("unavailable");
  expect(update.apply).toHaveBeenCalledTimes(1);
  // Checking for a release still runs after the fallback reload budget is spent.
  expect(update.prepare).toHaveBeenCalledTimes(2);
  waiting = true;
  const newerWorker = await prepareBrowserRecovery(request);
  expect(newerWorker).toBe("updating");
  expect(update.prepare).toHaveBeenCalledTimes(3);
  expect(update.apply).toHaveBeenCalledTimes(2);
});
