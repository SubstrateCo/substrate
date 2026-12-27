import { createRedisSubscription } from "./redis-subscription";
import { expect, spyOn, test } from "bun:test";
import { Effect } from "effect";

test("stopping before startup settles later starts without opening a subscription", async () => {
  const availability: boolean[] = [];
  let attempts = 0;
  const subscription = createRedisSubscription(
    "redis://127.0.0.1:1",
    "Test",
    (available) => availability.push(available),
    () => {
      attempts++;
      return Effect.never;
    },
  );
  await subscription.stop();
  await subscription.start();
  await subscription.start();
  await subscription.stop();
  expect(attempts).toBe(0);
  expect(availability).toEqual([false]);
}, 1_000);

test("stopping during startup settles the pending start without reporting availability", async () => {
  const url = process.env.TEST_VALKEY_URL;
  if (!url) throw new Error("TEST_VALKEY_URL is required.");
  const entered = Promise.withResolvers<void>();
  const availability: boolean[] = [];
  const subscription = createRedisSubscription(
    url,
    "Test",
    (available) => availability.push(available),
    () => {
      entered.resolve();
      return Effect.never;
    },
  );
  const starting = subscription.start();
  try {
    await entered.promise;
    await subscription.stop();
    await starting;
    expect(availability).toEqual([false, false]);
  } finally {
    await subscription.stop();
  }
});

test("a ready subscription reports a failed attempt safely and restores availability on reconnect", async () => {
  const url = process.env.TEST_VALKEY_URL;
  if (!url) throw new Error("TEST_VALKEY_URL is required.");
  const availability: boolean[] = [];
  const reconnected = Promise.withResolvers<void>();
  let attempts = 0;
  let failAttempt: ((cause: unknown) => void) | undefined;
  const warning = spyOn(console, "warn").mockImplementation(() => {});
  const subscription = createRedisSubscription(
    url,
    "Test",
    (available) => {
      availability.push(available);
      if (available && attempts === 2) reconnected.resolve();
    },
    ({ fail, ready, down }) => {
      attempts++;
      failAttempt = fail;
      ready();
      return down;
    },
  );
  try {
    await subscription.start();
    await subscription.start();
    expect(attempts).toBe(1);
    expect(availability).toEqual([false, true]);
    failAttempt?.(new Error("redis://user:secret@example.test/private"));
    await reconnected.promise;
    expect(availability).toEqual([false, true, false, true]);
    expect(warning.mock.calls).toEqual([["Test subscription failed; reconnecting."]]);
    await subscription.stop();
    await subscription.start();
    expect(attempts).toBe(2);
    expect(availability.at(-1)).toBe(false);
    expect(warning).toHaveBeenCalledTimes(1);
  } finally {
    await subscription.stop();
    warning.mockRestore();
  }
});
