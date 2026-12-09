import {
  apiProtocol,
  apiProtocolHeader,
  compatibilityFailure,
} from "@substrate/contracts/compatibility";

import { createWorkerCompatibility } from "./compatibility";
import { expect, mock, test } from "bun:test";

test("a worker stamps its own requests and stops background writes after an incompatible response", async () => {
  const policy = { supportedProtocols: [apiProtocol + 1] };
  const notify = mock(() => {});
  const fetcher = mock(async (_input: RequestInfo | URL, init?: RequestInit) => {
    expect(new Headers(init?.headers).get(apiProtocolHeader)).toBe(String(apiProtocol));
    return Response.json(compatibilityFailure(policy), { status: 409 });
  });
  const worker = createWorkerCompatibility(
    Object.assign(fetcher, { preconnect: globalThis.fetch.preconnect }),
    notify,
  );
  await worker.fetch("/api/v1/attention");
  expect(worker.isBlocked()).toBe(true);
  expect(notify).toHaveBeenCalledWith(policy);
  await worker.fetch("/api/v1/notifications/push/subscription", { method: "PUT", body: "{}" });
  expect(fetcher).toHaveBeenCalledTimes(1);
  worker.confirm(policy);
  expect(worker.isBlocked()).toBe(true);
  worker.confirm({ supportedProtocols: [apiProtocol] });
  expect(worker.isBlocked()).toBe(false);
});

test("an older page cannot block a worker that the server still supports", () => {
  const worker = createWorkerCompatibility(globalThis.fetch, () => {});
  worker.observe({ supportedProtocols: [apiProtocol] });
  expect(worker.isBlocked()).toBe(false);
});
