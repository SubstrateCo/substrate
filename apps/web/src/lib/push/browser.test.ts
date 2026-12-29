import { disablePush, readPushState, syncPush } from "./browser";
import { expect, mock, test } from "bun:test";

function memoryStorage(entries: Record<string, string> = {}) {
  const values = new Map(Object.entries(entries));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
}

test("reading and disabling push each resolve one current worker registration", async () => {
  const close = mock(() => {});
  const getSubscription = mock(async () => null);
  const getRegistration = mock(async () => ({
    getNotifications: async () => [{ close }],
    pushManager: { getSubscription },
  }));
  const notification = { permission: "granted" };
  const globals = {
    navigator: { serviceWorker: { getRegistration } },
    window: { PushManager: {}, Notification: notification },
    Notification: notification,
    matchMedia: () => ({ matches: false }),
    localStorage: memoryStorage({ "substrate:push-owner": "user" }),
  };
  const previous = new Map(
    Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]),
  );
  try {
    for (const [key, value] of Object.entries(globals))
      Object.defineProperty(globalThis, key, { configurable: true, value });
    expect(await readPushState("user", "key")).toBe("off");
    expect(getRegistration).toHaveBeenCalledTimes(1);
    await disablePush();
    expect(close).toHaveBeenCalledTimes(1);
    expect(globals.localStorage.getItem("substrate:push-owner")).toBeNull();
    expect(getSubscription).toHaveBeenCalledTimes(2);
    expect(getRegistration).toHaveBeenCalledTimes(2);
  } finally {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});

function browser(owner: string) {
  const storage = memoryStorage({ "substrate:push-owner": owner });
  let endpoint = "https://fcm.googleapis.com/fcm/send/first";
  const saved: string[] = [];
  let unsubscribed = 0;
  const deps = {
    granted: () => true,
    storage,
    subscription: async () => ({
      toJSON: () => ({ endpoint, keys: { p256dh: "key", auth: "auth" } }),
      unsubscribe: async () => {
        unsubscribed++;
        return true;
      },
    }),
    save: async (input: { endpoint: string }) => {
      saved.push(input.endpoint);
      return null;
    },
  };
  return {
    sync: (userId: string, sessionId: string) => syncPush(userId, sessionId, deps),
    deps,
    storage,
    renew: (next: string) => (endpoint = next),
    saved,
    unsubscribed: () => unsubscribed,
  };
}

test("each start of the same session saves an unchanged subscription only once", async () => {
  const push = browser("user");
  await push.sync("user", "session");
  await push.sync("user", "session");
  await push.sync("user", "session");
  expect(push.saved).toEqual(["https://fcm.googleapis.com/fcm/send/first"]);
});

test("a new session or a renewed subscription is saved again", async () => {
  const push = browser("user");
  await push.sync("user", "session");
  await push.sync("user", "next-session");
  push.renew("https://fcm.googleapis.com/fcm/send/second");
  await push.sync("user", "next-session");
  expect(push.saved).toEqual([
    "https://fcm.googleapis.com/fcm/send/first",
    "https://fcm.googleapis.com/fcm/send/first",
    "https://fcm.googleapis.com/fcm/send/second",
  ]);
});

test("another account's subscription is removed, not saved", async () => {
  const push = browser("someone-else");
  await push.sync("user", "session");
  expect(push.saved).toEqual([]);
  expect(push.unsubscribed()).toBe(1);
});

test("a retired session does not save or remove the next account's subscription", async () => {
  const push = browser("user");
  const pending = Promise.withResolvers<Awaited<ReturnType<typeof push.deps.subscription>>>();
  const controller = new AbortController();
  const syncing = syncPush("user", "session", {
    ...push.deps,
    subscription: () => pending.promise,
    signal: controller.signal,
  });
  controller.abort();
  push.storage.setItem("substrate:push-owner", "next-user");
  pending.resolve(await push.deps.subscription());
  await syncing;
  expect(push.saved).toEqual([]);
  expect(push.unsubscribed()).toBe(0);
  expect(push.storage.getItem("substrate:push-owner")).toBe("next-user");
});

test("a retired save cannot mark the next session as saved", async () => {
  const push = browser("user");
  const saving = Promise.withResolvers<null>();
  const started = Promise.withResolvers<void>();
  const controller = new AbortController();
  const syncing = syncPush("user", "session", {
    ...push.deps,
    signal: controller.signal,
    save: async () => {
      started.resolve();
      return saving.promise;
    },
  });
  await started.promise;
  controller.abort();
  saving.resolve(null);
  await syncing;
  expect(push.storage.getItem("substrate:push-saved")).toBeNull();
});

test("a failed save can be tried on the next app start", async () => {
  const push = browser("user");
  const failure = await syncPush("user", "session", {
    ...push.deps,
    save: async () => {
      throw new Error("offline");
    },
  }).catch((error: Error) => error);
  expect(failure).toEqual(new Error("offline"));
  await push.sync("user", "session");
  expect(push.saved).toEqual(["https://fcm.googleapis.com/fcm/send/first"]);
});
