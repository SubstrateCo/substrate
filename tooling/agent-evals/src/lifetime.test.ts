import { settleWorkers } from "./lifetime.ts";
import { expect, test } from "bun:test";

test("a rejected evidence write waits for sibling work before cleanup", async () => {
  const sibling = Promise.withResolvers<void>();
  const failed = new Error("synthetic evidence write failed");
  let cleaned = false;
  const running = settleWorkers([Promise.reject(failed), sibling.promise]).finally(() => {
    cleaned = true;
  });
  const observed = running.catch((error) => {
    if (!(error instanceof AggregateError)) throw error;
    return error;
  });
  await Promise.resolve();
  await Promise.resolve();
  expect(cleaned).toBe(false);
  sibling.resolve();
  const error = await observed;
  expect(error).toBeInstanceOf(AggregateError);
  if (!(error instanceof AggregateError)) throw new Error("Expected worker failures");
  expect(error.errors).toContain(failed);
  expect(cleaned).toBe(true);
});

test("successful workers settle normally", async () => {
  expect(await settleWorkers([Promise.resolve(), Promise.resolve()])).toBeUndefined();
});
