import { apiProtocol, compatibilityPolicy } from "@substrate/contracts/compatibility";

import { createDesktopCompatibility } from "./compatibility.ts";
import { expect, test } from "bun:test";

const incompatiblePolicy = { supportedProtocols: [apiProtocol + 1] };

test("a rejected suspension must succeed on retry before compatible service resumes", async () => {
  let attempts = 0;
  const compatibility = createDesktopCompatibility({
    backend: "https://api.test",
    fetch: async () => Response.json(compatibilityPolicy),
    changed: () => {},
    suspend: async () => {
      if (++attempts < 3) throw new Error("suspension failed");
    },
  });
  compatibility.block(incompatiblePolicy);
  await Promise.resolve();
  expect((await compatibility.check()).status).toBe("blocked");
  expect((await compatibility.check()).status).toBe("compatible");
  expect(attempts).toBe(3);
});

test("ten wake checks verify the server without repeating the compatible notification", async () => {
  let checks = 0;
  const changes: string[] = [];
  let policy = compatibilityPolicy;
  const compatibility = createDesktopCompatibility({
    backend: "https://api.test",
    fetch: async () => {
      checks++;
      return Response.json(policy);
    },
    changed: (state) => changes.push(state.status),
    suspend: async () => {},
  });
  await compatibility.check();
  for (let i = 0; i < 10; i++) await compatibility.check();
  expect(checks).toBe(11);
  expect(changes).toEqual(["compatible"]);
  policy = { supportedProtocols: [apiProtocol, apiProtocol + 1] };
  expect(await compatibility.check()).toEqual({ status: "compatible", policy });
  compatibility.invalidate();
  await compatibility.check();
  expect(changes).toEqual(["compatible", "compatible", "unknown", "compatible"]);
});

test("bootstrap coalesces checks and does not admit native work before a valid policy", async () => {
  const response = Promise.withResolvers<Response>();
  let requests = 0;
  const compatibility = createDesktopCompatibility({
    backend: "https://api.test",
    fetch: () => {
      requests++;
      return response.promise;
    },
    changed: () => {},
    suspend: async () => {},
  });
  expect(compatibility.available()).toBe(false);
  const first = compatibility.check();
  const second = compatibility.check();
  expect(requests).toBe(1);
  response.resolve(Response.json(compatibilityPolicy));
  await Promise.all([first, second]);
  expect(compatibility.available()).toBe(true);
});

test("a failed initial policy check remains unavailable, rather than assuming compatibility", async () => {
  const compatibility = createDesktopCompatibility({
    backend: "https://api.test",
    fetch: async () => Response.json({ oldEnvelope: compatibilityPolicy }),
    changed: () => {},
    suspend: async () => {},
  });
  expect(await compatibility.check()).toEqual({ status: "unreachable" });
  expect(compatibility.available()).toBe(false);
});

test("renderer reports only tighten the block and never replace an authoritative check", async () => {
  let requests = 0;
  const compatibility = createDesktopCompatibility({
    backend: "https://api.test",
    fetch: async () => {
      requests++;
      return Response.json(compatibilityPolicy);
    },
    changed: () => {},
    suspend: async () => {},
  });
  await compatibility.check();
  compatibility.block(incompatiblePolicy);
  compatibility.block(compatibilityPolicy);
  expect(compatibility.get()).toEqual({ status: "blocked", policy: incompatiblePolicy });
  expect(requests).toBe(1);
});

test("a background mismatch latches once and notifies before shutdown", async () => {
  const steps: string[] = [];
  const compatibility = createDesktopCompatibility({
    backend: "https://api.test",
    fetch: async () => Response.json(compatibilityPolicy),
    changed: () => {
      steps.push("blocked");
    },
    suspend: async () => {
      expect(compatibility.blocked()).toEqual(incompatiblePolicy);
      steps.push("shutdown");
    },
  });
  compatibility.block(incompatiblePolicy);
  compatibility.block({ supportedProtocols: [apiProtocol + 2] });
  expect(steps).toEqual(["blocked", "shutdown"]);
});

test("only a valid supported policy releases a block after native shutdown", async () => {
  const stopped = Promise.withResolvers<void>();
  let response = Response.json({ bad: true });
  const compatibility = createDesktopCompatibility({
    backend: "https://api.test",
    fetch: async () => response,
    changed: () => {},
    suspend: () => stopped.promise,
  });
  compatibility.block(incompatiblePolicy);
  expect(await compatibility.check()).toEqual({
    status: "blocked",
    policy: incompatiblePolicy,
  });
  expect(compatibility.blocked()).not.toBeNull();
  response = Response.json(compatibilityPolicy);
  const checking = compatibility.check();
  await Promise.resolve();
  expect(compatibility.blocked()).not.toBeNull();
  stopped.resolve();
  await checking;
  expect(compatibility.blocked()).toBeNull();
});

test("a mismatch arriving during a policy check wins over its older compatible response", async () => {
  const response = Promise.withResolvers<Response>();
  const compatibility = createDesktopCompatibility({
    backend: "https://api.test",
    fetch: () => response.promise,
    changed: () => {},
    suspend: async () => {},
  });
  const checking = compatibility.check();
  compatibility.block(incompatiblePolicy);
  response.resolve(Response.json(compatibilityPolicy));
  expect(await checking).toEqual({ status: "blocked", policy: incompatiblePolicy });
  expect(compatibility.available()).toBe(false);
});
