import { syncPush } from "./browser";
import { expect, test } from "bun:test";

function memoryStorage(entries: Record<string, string> = {}) {
  const values = new Map(Object.entries(entries));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
}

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
