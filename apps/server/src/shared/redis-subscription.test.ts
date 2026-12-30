import { createRedisSubscription, redisReconnectSchedule } from "./redis-subscription";
import { expect, spyOn, test } from "bun:test";
import { Duration, Effect, Schedule } from "effect";

test("reconnects cap backoff before jitter and reset after a full minute", () => {
  const step = Effect.runSync(Schedule.toStep(redisReconnectSchedule));
  function checkDelay(elapsedMs: number, expectedBase: number) {
    const [base, delay] = Effect.runSync(step(0, Duration.millis(elapsedMs)));
    expect(base).toBe(expectedBase);
    expect(Duration.toMillis(delay)).toBeGreaterThanOrEqual(expectedBase * 0.75);
    expect(Duration.toMillis(delay)).toBeLessThanOrEqual(expectedBase * 1.25);
  }
  for (const base of [1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000]) {
    checkDelay(59_999, base);
  }
  checkDelay(60_000, 1_000);
  checkDelay(0, 2_000);
});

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
  const entered = Promise.withResolvers<() => void>();
  const availability: boolean[] = [];
  const subscription = createRedisSubscription(
    url,
    "Test",
    (available) => availability.push(available),
    ({ ready }) => {
      entered.resolve(ready);
      return Effect.never;
    },
  );
  const starting = subscription.start();
  try {
    const lateReady = await entered.promise;
    await subscription.stop();
    await starting;
    lateReady();
    expect(availability).toEqual([false, false]);
  } finally {
    await subscription.stop();
  }
});

test("failure before readiness settles startup and ignores late readiness", async () => {
  const url = process.env.TEST_VALKEY_URL;
  if (!url) throw new Error("TEST_VALKEY_URL is required.");
  const availability: boolean[] = [];
  const subscription = createRedisSubscription(
    url,
    "Test",
    (available) => availability.push(available),
    ({ fail, ready, down }) => {
      fail(new Error("disconnected"));
      ready();
      return down;
    },
  );
  try {
    await subscription.start();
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
