import { ServiceError } from "../service-result";
import { createRateLimiter } from "./store";
import type { RatePolicy } from "./types";
import { RedisClient } from "bun";
import { afterEach, expect, test } from "bun:test";
import { rejects } from "node:assert/strict";

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0)) await close();
});

async function fixture() {
  const url = process.env.TEST_VALKEY_URL ?? process.env.VALKEY_URL;
  if (!url) throw new Error("Rate-limit tests require TEST_VALKEY_URL or VALKEY_URL.");
  const prefix = `substrate:rate-test:${crypto.randomUUID()}`;
  const first = createRateLimiter({ url, prefix });
  const second = createRateLimiter({ url, prefix });
  const client = new RedisClient(url);
  await client.connect();
  cleanup.push(async () => {
    first.close();
    second.close();
    const keys = await client.send("KEYS", [`${prefix}:*`]);
    if (Array.isArray(keys) && keys.length) await client.send("DEL", keys.map(String));
    client.close();
  });
  return { first, second, client, prefix };
}

test("independent API instances share one burst under concurrent admission", async () => {
  const { first, second } = await fixture();
  const policy: RatePolicy = { name: "tools", kind: "bucket", capacity: 10, refillPerSecond: 0.01 };
  const decisions = await Promise.all(
    Array.from({ length: 40 }, (_, i) => (i % 2 ? first : second).consume(policy, ["user"])),
  );
  expect(decisions.filter((decision) => decision.allowed)).toHaveLength(10);
  expect(
    decisions.filter((decision) => !decision.allowed).every((d) => d.retryAfterSeconds > 0),
  ).toBe(true);
});

test("weighted work is denied without spending remaining tokens and policy subjects are isolated", async () => {
  const { first, second } = await fixture();
  const policy: RatePolicy = {
    name: "writes",
    kind: "bucket",
    capacity: 100,
    refillPerSecond: 0.01,
  };
  expect((await first.consume(policy, ["user"], 60)).allowed).toBe(true);
  expect((await second.consume(policy, ["user"], 50)).allowed).toBe(false);
  expect((await first.consume(policy, ["user"], 40)).allowed).toBe(true);
  expect((await second.consume(policy, ["other-user"], 100)).allowed).toBe(true);
  expect((await second.consume({ ...policy, name: "reads" }, ["user"], 100)).allowed).toBe(true);
});

test("fixed-window denials do not extend expiry and a new window restores the allowance", async () => {
  const { first, second, client, prefix } = await fixture();
  const policy: RatePolicy = { name: "auth", kind: "window", capacity: 2, windowSeconds: 60 };
  expect((await first.consume(policy, ["ip"])).allowed).toBe(true);
  expect((await second.consume(policy, ["ip"])).allowed).toBe(true);
  const keys = await client.send("KEYS", [`${prefix}:*`]);
  if (!Array.isArray(keys) || keys.length !== 1) throw new Error("Expected one counter.");
  const key = String(keys[0]);
  await client.send("PEXPIRE", [key, "10000"]);
  expect(await first.consume(policy, ["ip"])).toMatchObject({ allowed: false });
  const ttl = Number(await client.send("PTTL", [key]));
  expect(ttl).toBeGreaterThan(0);
  expect(ttl).toBeLessThanOrEqual(10_000);
  await client.send("DEL", [key]);
  expect((await second.consume(policy, ["ip"])).allowed).toBe(true);
});

test("idle token buckets expire and reconnecting an API does not reset a shared allowance", async () => {
  const { first, client, prefix } = await fixture();
  const policy: RatePolicy = {
    name: "tool",
    kind: "bucket",
    capacity: 3,
    refillPerSecond: 0.5,
  };
  expect((await first.consume(policy, ["org", "user", "tool"], 3)).allowed).toBe(true);
  first.close();
  expect((await first.consume(policy, ["org", "user", "tool"])).allowed).toBe(false);
  const keys = await client.send("KEYS", [`${prefix}:*`]);
  if (!Array.isArray(keys)) throw new Error("Expected keys.");
  const ttl = Number(await client.send("PTTL", [String(keys[0])]));
  expect(ttl).toBeGreaterThan(0);
  expect(ttl).toBeLessThanOrEqual(6_000);
});

test("interface buckets preserve fractional refill instead of fixed-window resets", async () => {
  const { first, client, prefix } = await fixture();
  const policy: RatePolicy = {
    name: "fractional",
    kind: "bucket",
    capacity: 3,
    refillPerSecond: 0.5,
  };
  await first.consume(policy, ["user"], 3);
  const keys = await client.send("KEYS", [`${prefix}:*`]);
  if (!Array.isArray(keys)) throw new Error("Expected keys.");
  const key = String(keys[0]);
  const time = await client.send("TIME", []);
  if (!Array.isArray(time)) throw new Error("Expected server time.");
  const now = Number(time[0]) * 1000 + Math.floor(Number(time[1]) / 1000);
  await client.send("HSET", [key, "tokens", "0", "at", String(now - 1000)]);
  expect(await first.consume(policy, ["user"])).toMatchObject({
    allowed: false,
    retryAfterSeconds: 1,
  });
  await client.send("HSET", [key, "tokens", "0.75", "at", String(now - 1000)]);
  expect((await first.consume(policy, ["user"])).allowed).toBe(true);
});

test("a negative window counter cannot grant extra allowance", async () => {
  const { first, client, prefix } = await fixture();
  const policy: RatePolicy = { name: "auth", kind: "window", capacity: 1, windowSeconds: 60 };
  await first.consume(policy, ["user"]);
  const keys = await client.send("KEYS", [`${prefix}:*`]);
  if (!Array.isArray(keys) || keys.length !== 1) throw new Error("Expected one counter.");
  await client.send("SET", [String(keys[0]), "-1", "KEEPTTL"]);
  await rejects(first.consume(policy, ["user"]), { code: "SERVICE_UNAVAILABLE" });
});

test("a corrupt bucket fails closed without resetting the allowance", async () => {
  const { first, client, prefix } = await fixture();
  const policy: RatePolicy = { name: "tools", kind: "bucket", capacity: 1, refillPerSecond: 0.01 };
  await first.consume(policy, ["user"]);
  const keys = await client.send("KEYS", [`${prefix}:*`]);
  if (!Array.isArray(keys) || keys.length !== 1) throw new Error("Expected one bucket.");
  await client.send("HSET", [String(keys[0]), "tokens", "invalid"]);
  await rejects(first.consume(policy, ["user"]), { code: "SERVICE_UNAVAILABLE" });
});

test("a store outage rejects within the admission deadline instead of allowing work", async () => {
  const limiter = createRateLimiter({
    url: "redis://127.0.0.1:1",
    prefix: "unreachable-test",
    timeoutMs: 50,
  });
  try {
    const started = performance.now();
    await rejects(
      limiter.consume({ name: "test", kind: "window", capacity: 1, windowSeconds: 60 }, ["user"]),
      (error) => {
        expect(error).toBeInstanceOf(ServiceError);
        expect(error).toMatchObject({
          code: "SERVICE_UNAVAILABLE",
          message: "Rate limiting is unavailable. Try again shortly.",
          retryAfterSeconds: 1,
        });
        return true;
      },
    );
    expect(performance.now() - started).toBeLessThan(1_000);
  } finally {
    limiter.close();
  }
});
