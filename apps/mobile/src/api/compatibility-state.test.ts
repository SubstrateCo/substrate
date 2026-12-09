import {
  apiProtocol,
  apiProtocolHeader,
  compatibilityFailure,
  compatibilityPolicy,
} from "@substrate/contracts/compatibility";

import { CompatibilityBlockedError, createMobileCompatibility } from "./compatibility-state";
import { createAuthenticatedFetch } from "./transport";
import { expect, test } from "bun:test";

const baseURL = "https://api.example.com";
const compatible = () => Response.json(compatibilityPolicy);
const incompatible = () =>
  Response.json(compatibilityFailure({ supportedProtocols: [apiProtocol + 1] }), { status: 409 });
const rejected = (promise: Promise<Response>) => promise.catch((error: Error) => error);

test("startup blocks auth and business calls until an uncached policy is verified", async () => {
  const policy = Promise.withResolvers<Response>();
  const requests: { url: string; init?: RequestInit }[] = [];
  const gate = createMobileCompatibility(baseURL, async (input, init) => {
    requests.push({ url: input instanceof Request ? input.url : input.toString(), init });
    return policy.promise;
  });
  expect(await rejected(gate.fetch(`${baseURL}/api/mobile/tasks`))).toBeInstanceOf(
    CompatibilityBlockedError,
  );
  expect(await rejected(gate.fetch(`${baseURL}/api/auth/get-session`))).toBeInstanceOf(
    CompatibilityBlockedError,
  );
  expect(requests).toHaveLength(0);
  const checking = gate.check();
  expect(gate.check()).toBe(checking);
  expect(requests[0]?.url).toBe(`${baseURL}/api/compatibility`);
  expect(requests[0]?.init).toMatchObject({
    cache: "no-store",
    credentials: "omit",
    redirect: "error",
  });
  policy.resolve(compatible());
  await checking;
  expect(gate.getSnapshot().status).toBe("ready");
});

test("network and malformed policy errors stay closed without claiming an old app", async () => {
  let response = new Response("not a policy");
  const gate = createMobileCompatibility(baseURL, async () => response);
  await gate.check();
  expect(gate.getSnapshot().status).toBe("unreachable");
  response = compatible();
  // There is no automatic retry. Only the explicit check can reopen the gate.
  expect(await rejected(gate.fetch(`${baseURL}/api/mobile/tasks`))).toBeInstanceOf(
    CompatibilityBlockedError,
  );
  await gate.check();
  expect(gate.getSnapshot().status).toBe("ready");
});

test("offline startup is unreachable and never sends a business request", async () => {
  let requests = 0;
  const gate = createMobileCompatibility(baseURL, async () => {
    requests++;
    throw new TypeError("Network unavailable");
  });
  await gate.check();
  expect(gate.getSnapshot()).toEqual({ status: "unreachable", checking: false });
  expect(await rejected(gate.fetch(`${baseURL}/api/mobile/tasks`))).toBeInstanceOf(
    CompatibilityBlockedError,
  );
  expect(requests).toBe(1);
});

test("coalesced compatible refreshes keep the mounted runtime ready", async () => {
  const policy = Promise.withResolvers<Response>();
  let requests = 0;
  const gate = createMobileCompatibility(baseURL, async () => {
    requests++;
    return requests === 1 ? compatible() : policy.promise;
  });
  await gate.check();
  const statuses: string[] = [];
  const unsubscribe = gate.subscribe(() => statuses.push(gate.getSnapshot().status));
  const foreground = gate.check();
  const networkReturn = gate.check();
  expect(networkReturn).toBe(foreground);
  expect(requests).toBe(2);
  expect(gate.getSnapshot()).toEqual({ status: "ready", checking: true });
  policy.resolve(compatible());
  await foreground;
  expect(statuses).toEqual(["ready", "ready"]);
  expect(gate.getSnapshot()).toEqual({ status: "ready", checking: false });
  unsubscribe();
});

test("an unsupported bootstrap requires an upgrade, not sign-in", async () => {
  const gate = createMobileCompatibility(baseURL, async () =>
    Response.json({ supportedProtocols: [apiProtocol + 1] }),
  );
  await gate.check();
  expect(gate.getSnapshot().status).toBe("incompatible");
  expect(await rejected(gate.fetch(`${baseURL}/api/auth/sign-in/email`))).toBeInstanceOf(
    CompatibilityBlockedError,
  );
});

test("native transport stamps product calls and latches 409 across offline rechecks", async () => {
  let offline = false;
  const requests: { url: string; headers: Headers }[] = [];
  const gate = createMobileCompatibility(baseURL, async (input, init) => {
    if (offline) throw new TypeError("Network unavailable");
    const url = input instanceof Request ? input.url : input.toString();
    requests.push({ url, headers: new Headers(init?.headers) });
    return url.endsWith("/api/compatibility") ? compatible() : incompatible();
  });
  const transport = createAuthenticatedFetch({
    baseURL,
    native: true,
    origin: "substrate-mobile://",
    getCookie: () => "session=private",
    fetch: gate.fetch,
  });
  await gate.check();
  const response = await transport(`${baseURL}/api/mobile/tasks`, { method: "POST" });
  expect(response.status).toBe(409);
  expect(requests[1]?.headers.get(apiProtocolHeader)).toBe(String(apiProtocol));
  expect(requests[1]?.headers.get("cookie")).toBe("session=private");
  expect(gate.getSnapshot().status).toBe("incompatible");
  offline = true;
  await gate.check();
  expect(gate.getSnapshot()).toEqual({ status: "incompatible", checking: false });
  expect(await rejected(transport(`${baseURL}/api/mobile/tasks`))).toBeInstanceOf(
    CompatibilityBlockedError,
  );
  expect(requests).toHaveLength(2);
  offline = false;
  await gate.check();
  expect(gate.getSnapshot().status).toBe("ready");
});

test("auth is not stamped, unrelated conflicts do not close the gate, and storage is rejected", async () => {
  const headers: Headers[] = [];
  const gate = createMobileCompatibility(baseURL, async (input, init) => {
    const url = input instanceof Request ? input.url : input.toString();
    if (url.endsWith("/api/compatibility")) return compatible();
    headers.push(new Headers(init?.headers));
    return new Response(null, { status: 409 });
  });
  await gate.check();
  await gate.fetch(`${baseURL}/api/auth/get-session`);
  expect(headers[0]?.has(apiProtocolHeader)).toBe(false);
  await gate.fetch(`${baseURL}/api/v1/tasks`);
  expect(headers[1]?.get(apiProtocolHeader)).toBe(String(apiProtocol));
  expect(gate.getSnapshot().status).toBe("ready");
  expect(await rejected(gate.fetch("https://storage.example.com/api/v1/tasks"))).toHaveProperty(
    "message",
    expect.stringContaining("only accepts"),
  );
  expect(headers).toHaveLength(2);
});

test("a gate closed while native credentials load prevents the API write", async () => {
  const cookie = Promise.withResolvers<string>();
  let requests = 0;
  const gate = createMobileCompatibility(baseURL, async () => {
    requests++;
    return compatible();
  });
  await gate.check();
  const transport = createAuthenticatedFetch({
    baseURL,
    native: true,
    origin: "substrate-mobile://",
    getCookie: () => cookie.promise,
    fetch: gate.fetch,
  });
  const write = transport(`${baseURL}/api/mobile/tasks`, { method: "POST" });
  gate.incompatible({ supportedProtocols: [apiProtocol + 1] });
  cookie.resolve("session=private");
  expect(await rejected(write)).toBeInstanceOf(CompatibilityBlockedError);
  expect(requests).toBe(1);
});

test("late business results and stale policy checks cannot reopen a newer incompatibility", async () => {
  const business = Promise.withResolvers<Response>();
  const policy = Promise.withResolvers<Response>();
  let initial = true;
  const gate = createMobileCompatibility(baseURL, async (input) => {
    const url = input instanceof Request ? input.url : input.toString();
    if (!url.endsWith("/api/compatibility")) return business.promise;
    if (initial) {
      initial = false;
      return compatible();
    }
    return policy.promise;
  });
  await gate.check();
  const request = gate.fetch(`${baseURL}/api/mobile/tasks`);
  const checking = gate.check();
  gate.incompatible({ supportedProtocols: [apiProtocol + 1] });
  policy.resolve(compatible());
  await checking;
  business.resolve(Response.json({ private: "data" }));
  expect(await rejected(request)).toBeInstanceOf(CompatibilityBlockedError);
  expect(gate.getSnapshot().status).toBe("incompatible");
});
