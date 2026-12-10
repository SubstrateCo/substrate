import { apiProtocol, compatibilityPolicy } from "@substrate/contracts/compatibility";

import { createMobileCompatibility } from "../compatibility-state";
import { createAuthenticatedRealtime, type RealtimeSocket } from "./realtime-transport";
import { expect, test } from "bun:test";

function socket(): RealtimeSocket {
  return { onmessage: null, onclose: null, onerror: null, close() {} };
}

function closeEvent(code: number): CloseEvent {
  // SAFETY: The transport reads only code; no browser-specific event fields are used.
  return { code } as CloseEvent;
}

test("a ready frame with the current policy opens realtime without a recovery check", async () => {
  const transport = socket();
  const events: string[] = [];
  let rechecks = 0;
  const realtime = createAuthenticatedRealtime({
    baseURL: "https://api.example.com",
    native: false,
    origin: "substrate-mobile://",
    getCookie: async () => "",
    createSocket: () => transport,
    recheckCompatibility: async () => {
      rechecks++;
    },
  });
  realtime.onEvent((event) => events.push(event.type));
  try {
    await realtime.connect({ organizationId: null });
    transport.onmessage?.(
      new MessageEvent("message", {
        data: JSON.stringify({ version: 1, type: "ready", compatibility: compatibilityPolicy }),
      }),
    );
    expect(events).toContain("ready");
    expect(rechecks).toBe(0);
  } finally {
    await realtime.disconnect();
  }
});

test("missing realtime policy triggers a compatibility recheck without auth revocation", async () => {
  const transport = socket();
  const checked = Promise.withResolvers<void>();
  const statuses: string[] = [];
  const realtime = createAuthenticatedRealtime({
    baseURL: "https://api.example.com",
    native: false,
    origin: "substrate-mobile://",
    getCookie: async () => "",
    createSocket: () => transport,
    recheckCompatibility: async () => {
      checked.resolve();
    },
  });
  realtime.onEvent((event) => {
    if (event.type === "status") statuses.push(event.status);
  });
  try {
    await realtime.connect({ organizationId: null });
    transport.onmessage?.(
      new MessageEvent("message", {
        data: JSON.stringify({ version: 1, type: "ready" }),
      }),
    );
    await checked.promise;
    expect(statuses).not.toContain("forbidden");
    expect(statuses.at(-1)).toBe("disconnected");
  } finally {
    await realtime.disconnect();
  }
});

for (const failure of ["incompatible", "unreachable"] as const) {
  test(`an opaque failed upgrade rechecks policy and stops retries when ${failure}`, async () => {
    let policyReads = 0;
    let opened = 0;
    const gate = createMobileCompatibility("https://api.example.com", async () => {
      policyReads++;
      if (policyReads === 1) return Response.json(compatibilityPolicy);
      if (failure === "unreachable") throw new TypeError("Network unavailable");
      return Response.json({ supportedProtocols: [apiProtocol + 1] });
    });
    await gate.check();
    const transport = socket();
    const statuses: string[] = [];
    const realtime = createAuthenticatedRealtime({
      baseURL: "https://api.example.com",
      native: false,
      origin: "substrate-mobile://",
      getCookie: async () => "",
      createSocket() {
        opened++;
        return transport;
      },
      isCompatible: () => gate.getSnapshot().status === "ready",
      recheckCompatibility: () => gate.check(),
    });
    realtime.onEvent((event) => {
      if (event.type === "status") statuses.push(event.status);
    });
    try {
      await realtime.connect({ organizationId: null });
      transport.onerror?.(new Event("error"));
      transport.onclose?.(closeEvent(1006));
      await new Promise((resolve) => setTimeout(resolve, 550));
      expect(policyReads).toBe(2);
      expect(gate.getSnapshot().status).toBe(failure);
      expect(opened).toBe(1);
      expect(statuses).not.toContain("forbidden");
    } finally {
      await realtime.disconnect();
    }
  });
}

test("intentional socket shutdown does not start a compatibility recheck", async () => {
  let rechecks = 0;
  const transport = socket();
  transport.close = () => transport.onclose?.(closeEvent(1000));
  const realtime = createAuthenticatedRealtime({
    baseURL: "https://api.example.com",
    native: false,
    origin: "substrate-mobile://",
    getCookie: async () => "",
    createSocket: () => transport,
    recheckCompatibility: async () => {
      rechecks++;
    },
  });
  await realtime.connect({ organizationId: null });
  await realtime.disconnect();
  expect(rechecks).toBe(0);
});

test("native realtime waits for the secure cookie and uses only the mobile API websocket", async () => {
  const opened: { url: string; headers?: Record<string, string> }[] = [];
  const realtime = createAuthenticatedRealtime({
    baseURL: "https://api.example.com",
    native: true,
    origin: "substrate-mobile://",
    getCookie: async () => "session=secret",
    createSocket(url, headers) {
      opened.push({ url, headers });
      return socket();
    },
  });
  await realtime.connect({ organizationId: "team" });
  expect(opened).toEqual([
    {
      url: `wss://api.example.com/api/mobile/realtime?apiProtocol=${apiProtocol}&organizationId=team`,
      headers: { Cookie: "session=secret", Origin: "substrate-mobile://" },
    },
  ]);
  await realtime.disconnect();
});

test("compatibility closing while a cookie loads prevents opening a socket", async () => {
  const cookie = Promise.withResolvers<string>();
  let compatible = true;
  let opened = 0;
  const realtime = createAuthenticatedRealtime({
    baseURL: "https://api.example.com",
    native: true,
    origin: "substrate-mobile://",
    getCookie: () => cookie.promise,
    isCompatible: () => compatible,
    createSocket() {
      opened++;
      return socket();
    },
  });
  const pending = realtime.connect({ organizationId: null });
  compatible = false;
  cookie.resolve("session=private");
  await pending;
  expect(opened).toBe(0);
  await realtime.connect({ organizationId: null });
  expect(opened).toBe(0);
});

test("incompatible realtime policy reaches the app gate without publishing ready", async () => {
  const transport = socket();
  const policies: unknown[] = [];
  const events: unknown[] = [];
  const realtime = createAuthenticatedRealtime({
    baseURL: "https://api.example.com",
    native: false,
    origin: "substrate-mobile://",
    getCookie: async () => "",
    createSocket: () => transport,
    onIncompatible: (policy) => policies.push(policy),
  });
  realtime.onEvent((event) => events.push(event.type));
  await realtime.connect({ organizationId: null });
  transport.onmessage?.(
    new MessageEvent("message", {
      data: JSON.stringify({
        version: 1,
        type: "ready",
        organizationId: null,
        compatibility: { supportedProtocols: [apiProtocol + 1] },
      }),
    }),
  );
  expect(policies).toEqual([{ supportedProtocols: [apiProtocol + 1] }]);
  expect(events).not.toContain("ready");
  await realtime.disconnect();
});

test("a delayed secure cookie cannot reopen realtime after sign-out", async () => {
  const cookie = Promise.withResolvers<string>();
  let opened = false;
  const realtime = createAuthenticatedRealtime({
    baseURL: "https://api.example.com",
    native: true,
    origin: "substrate-mobile://",
    getCookie: () => cookie.promise,
    createSocket() {
      opened = true;
      return socket();
    },
  });
  const pending = realtime.connect({ organizationId: "team" });
  await realtime.disconnect();
  cookie.resolve("session=previous-account");
  await pending;
  expect(opened).toBe(false);
});

test("web realtime leaves authentication to browser cookies, without reading SecureStore", async () => {
  let headers: Record<string, string> | undefined;
  const realtime = createAuthenticatedRealtime({
    baseURL: "http://localhost:3101",
    native: false,
    origin: "substrate-mobile://",
    getCookie: async () => {
      throw new Error("Must not read native storage");
    },
    createSocket(_url, values) {
      headers = values;
      return socket();
    },
  });
  await realtime.connect({ organizationId: null });
  expect(headers).toBeUndefined();
  await realtime.disconnect();
});
