import { clearingHttpCache } from "./http-cache.ts";
import { expect, spyOn, test } from "bun:test";

test("ending the session clears the HTTP cache before the session stops", async () => {
  const steps: string[] = [];
  const ended = clearingHttpCache(
    () => ({
      clearCache: async () => {
        steps.push("cache cleared");
      },
    }),
    () => {
      steps.push("session stopped");
    },
  );
  await ended();
  expect(steps).toEqual(["cache cleared", "session stopped"]);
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
