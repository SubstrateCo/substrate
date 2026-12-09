import {
  apiProtocol,
  apiProtocolHeader,
  compatibilityFailure,
  compatibilityPath,
  compatibilityPolicy,
  createCompatibilityFetch,
  isSupportedApiProtocol,
  readCompatibilityFailure,
  supportsApiProtocol,
} from "./compatibility";
import { expect, mock, test } from "bun:test";

test("admission accepts only an explicitly supported protocol, not missing or coerced metadata", () => {
  expect(isSupportedApiProtocol(String(apiProtocol))).toBe(true);
  for (const value of [
    undefined,
    null,
    "",
    "0",
    String(apiProtocol + 1),
    `0${apiProtocol}`,
    `${apiProtocol}.0`,
    `${apiProtocol}, ${apiProtocol}`,
    ` ${apiProtocol}`,
  ]) {
    expect(isSupportedApiProtocol(value)).toBe(false);
  }
  expect(supportsApiProtocol({ supportedProtocols: [1, 3] }, 2)).toBe(false);
  expect(supportsApiProtocol({ supportedProtocols: [1, 3] }, 3)).toBe(true);
});

test("business requests carry protocol metadata without losing request options", async () => {
  const requests: Request[] = [];
  const fetcher = mock((input: Request | string | URL, init?: RequestInit) => {
    requests.push(
      input instanceof Request ? new Request(input, init) : new Request(String(input), init),
    );
    return Promise.resolve(Response.json({ success: true, data: "saved" }));
  });
  const wrapped = createCompatibilityFetch(fetcher);
  const abort = new AbortController();
  await wrapped(
    new Request("https://example.test/api/v1/tasks", {
      method: "POST",
      body: '{"title":"Keep this"}',
      headers: { "Content-Type": "application/json", "X-Request-Id": "save-1" },
      credentials: "include",
      signal: abort.signal,
    }),
    { headers: { "X-Extra": "kept" } },
  );
  const request = requests[0]!;
  expect(request.headers.get(apiProtocolHeader)).toBe(String(apiProtocol));
  expect(request.headers.get("X-Request-Id")).toBe("save-1");
  expect(request.headers.get("X-Extra")).toBe("kept");
  expect(request.credentials).toBe("include");
  expect(request.method).toBe("POST");
  expect(await request.text()).toBe('{"title":"Keep this"}');
  abort.abort();
  expect(request.signal.aborted).toBe(true);
});

test("auth, compatibility discovery, and signed storage requests are not modified", async () => {
  const fetcher = mock((_input: Request | string | URL, _init?: RequestInit) =>
    Promise.resolve(new Response()),
  );
  const wrapped = createCompatibilityFetch(fetcher);
  for (const address of [
    "https://example.test/api/auth/get-session",
    `https://example.test${compatibilityPath}`,
    "https://storage.test/bucket/object?signature=secret",
  ]) {
    const init = { headers: { "Content-Type": "application/octet-stream" } };
    await wrapped(address, init);
    expect(fetcher.mock.calls.at(-1)).toEqual([address, init]);
  }
});

test("typed incompatibility is reported without consuming the caller's error body", async () => {
  const policy = { supportedProtocols: [apiProtocol + 1] };
  const onIncompatible = mock();
  const wrapped = createCompatibilityFetch(
    () => Promise.resolve(Response.json(compatibilityFailure(policy), { status: 409 })),
    { onIncompatible },
  );
  const response = await wrapped("https://example.test/api/mobile/tasks");
  expect(onIncompatible.mock.calls).toEqual([[policy]]);
  expect(await response.json()).toEqual(compatibilityFailure(policy));
});

test("ordinary conflicts and proxy responses cannot trigger an update block", async () => {
  const responses = [
    Response.json({ success: false, error: { code: "CONFLICT" } }, { status: 409 }),
    new Response("<html>Bad gateway</html>", { status: 502 }),
    Response.json(
      { success: false, error: { code: "CLIENT_INCOMPATIBLE", compatibility: {} } },
      { status: 409 },
    ),
  ];
  for (const response of responses) {
    expect(await readCompatibilityFailure(response)).toBeNull();
  }
});

test("a latched block prevents network work but leaves recovery reachable", async () => {
  const fetcher = mock(() => Promise.resolve(new Response()));
  const wrapped = createCompatibilityFetch(fetcher, {
    blocked: () => compatibilityPolicy,
  });
  for (const path of ["/api/v1/tasks", "/api/mobile/tasks"]) {
    const response = await wrapped(`https://example.test${path}`, { method: "POST" });
    expect(response.status).toBe(409);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  }
  expect(fetcher).not.toHaveBeenCalled();
  await wrapped(`https://example.test${compatibilityPath}`, { cache: "no-store" });
  expect(fetcher).toHaveBeenCalledTimes(1);
});
