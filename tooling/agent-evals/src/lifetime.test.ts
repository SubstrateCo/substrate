import { settleWorkers } from "./lifetime.ts";
import { expect, test } from "bun:test";

test("a rejected evidence write waits for sibling work before cleanup", async () => {
  const sibling = Promise.withResolvers<void>();
  const failed = new Error("synthetic evidence write failed");
  let cleaned = false;
  const running = settleWorkers([Promise.reject(failed), sibling.promise]).finally(() => {
    cleaned = true;
  });
  const observed = running.catch((error: unknown) => error);
  await Promise.resolve();
  await Promise.resolve();
  expect(cleaned).toBe(false);
  sibling.resolve();
  const error = await observed;
  expect(error).toBeInstanceOf(AggregateError);
  expect((error as AggregateError).errors).toContain(failed);
  expect(cleaned).toBe(true);
});

test("successful workers settle normally", async () => {
  await expect(settleWorkers([Promise.resolve(), Promise.resolve()])).resolves.toBeUndefined();
});
