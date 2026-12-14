import { clearingHttpCache } from "./http-cache.ts";
import { expect, spyOn, test } from "bun:test";

test("session teardown waits for a pending HTTP cache clear to finish", async () => {
  const clearing = Promise.withResolvers<void>();
  let stopped = false;
  const ended = clearingHttpCache(
    () => ({ clearCache: () => clearing.promise }),
    () => {
      stopped = true;
    },
  );
  const ending = ended();
  try {
    await Promise.resolve();
    expect(stopped).toBe(false);
  } finally {
    clearing.resolve();
    await ending;
  }
  expect(stopped).toBe(true);
});

test("a failed cache clear does not block the sign-out", async () => {
  let stopped = false;
  const ended = clearingHttpCache(
    () => ({ clearCache: () => Promise.reject(new Error("busy")) }),
    () => {
      stopped = true;
    },
  );
  const logged = spyOn(console, "error").mockImplementation(() => {});
  try {
    await ended();
    await Promise.resolve();
    expect(logged).toHaveBeenCalledTimes(1);
  } finally {
    logged.mockRestore();
  }
  expect(stopped).toBe(true);
});
