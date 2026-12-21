import { MAX_FILE_BYTES } from "@substrate/contracts/files/input";
import { interfaceRunLimits } from "@substrate/contracts/interfaces/runtime";

import { isPublicAddress } from "../transport/public-web-fetch.ts";
import { interfaceImageFetch } from "./image-fetch.ts";
import { interfaceWebFetch } from "./web-fetch.ts";
import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";

async function scenario(name: string, image: boolean | "icon" = false) {
  let mode = "text";
  if (image) mode = "image";
  if (image === "icon") mode = "icon";
  const child = Bun.spawn(
    [
      process.execPath,
      fileURLToPath(new URL("./web-fetch.test-helper.ts", import.meta.url)),
      name,
      mode,
    ],
    { stdout: "pipe", stderr: "pipe" },
  );
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (exitCode !== 0) throw new Error(`Web fetch scenario failed: ${stderr}`);
  return JSON.parse(stdout);
}

test("an MCP icon uses public DNS checks and sends no credentials to its CDN", async () => {
  expect(await scenario("binary", "icon")).toMatchObject({
    uri: `data:image/png;base64,${Buffer.from("Moved").toString("base64")}`,
    sentHeaders: {},
    connections: 1,
    dnsLookups: 1,
    allAnswersRequested: true,
  });
});

test.each(["mixed-public-first", "mixed-private-first", "empty-dns", "dns-error"])(
  "an MCP icon rejects %s before any connection",
  async (name) => {
    expect(await scenario(name, "icon")).toMatchObject({ connections: 0, dnsLookups: 1 });
  },
);

test.each(["private-redirect", "wrong-type", "excess-limit"])(
  "an MCP icon rejects %s without returning image bytes",
  async (name) => {
    const result = await scenario(name, "icon");
    expect(result.bodyBytes).toBeUndefined();
    expect(result.requests).toEqual(["https://public.example.test/data"]);
    expect(result.connections).toBe(1);
  },
);

test("an MCP icon keeps exactly 100,000 bytes", async () => {
  expect(await scenario("exact-limit", "icon")).toMatchObject({
    bodyBytes: 100_000,
    destroyed: false,
  });
});

test("a desktop image preserves binary bytes and sends no credentials", async () => {
  expect(await scenario("binary", true)).toMatchObject({
    base64: Buffer.from([0, 255, 128, 1]).toString("base64"),
    contentType: "image/png",
    sentHeaders: {},
    connections: 1,
  });
});

test.each(["mixed-public-first", "mixed-private-first", "empty-dns"])(
  "a desktop image blocks %s before any connection",
  async (name) => {
    expect(await scenario(name, true)).toMatchObject({
      connections: 0,
      error: "public.example.test resolves to a private network address.",
    });
  },
);

test.each(["private-redirect", "wrong-type"])(
  "a desktop image rejects %s without following another URL",
  async (name) => {
    expect(await scenario(name, true)).toMatchObject({
      requests: ["https://public.example.test/data"],
      error: "Image unavailable.",
    });
  },
);

test("a desktop image rejects unlisted hosts and embedded credentials", async () => {
  const failure = (promise: Promise<unknown>) =>
    promise.then(
      () => null,
      (error: Error) => error.message,
    );
  expect(await failure(interfaceImageFetch([], "https://unlisted.example/image.png"))).toContain(
    "network hosts",
  );
  expect(
    await failure(
      interfaceImageFetch(
        ["public.example.test"],
        "https://user:secret@public.example.test/image.png",
      ),
    ),
  ).toContain("not allowed");
});

test("a desktop image accepts exactly 5 MiB and rejects a larger stream", async () => {
  expect(await scenario("exact-limit", true)).toMatchObject({
    bodyBytes: MAX_FILE_BYTES,
    destroyed: false,
  });
  expect(await scenario("excess-limit", true)).toMatchObject({
    destroyed: true,
    error: `The response is larger than ${MAX_FILE_BYTES / 1_000_000} MB.`,
  });
});

test("loopback, private, link-local, reserved and mapped private addresses are not public", () => {
  for (const address of [
    "127.0.0.1",
    "10.1.2.3",
    "172.20.0.1",
    "192.168.1.10",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "::1",
    "fd00::1",
    "fe80::1",
    "::ffff:127.0.0.1",
    "168.63.129.16",
    "192.0.2.1",
    "64:ff9b::a00:1",
    "2002:7f00:1::1",
    "2001:db8::1",
    "not an address",
  ])
    expect({ address, public: isPublicAddress(address) }).toEqual({ address, public: false });
  for (const address of ["93.184.215.14", "2606:4700::1111", "::ffff:8.8.8.8"])
    expect({ address, public: isPublicAddress(address) }).toEqual({ address, public: true });
});

test("a host the interface does not list is refused before any connection", async () => {
  const refused = interfaceWebFetch(["api.example.com"], {
    url: "https://other.example.com/data",
    method: "GET",
    headers: {},
  });
  const error = await refused.then(
    () => null,
    (error: Error) => error,
  );
  expect(error?.message).toContain("is not in this interface's network hosts");
});

test.each(["mixed-public-first", "mixed-private-first", "empty-dns"])(
  "%s DNS answers fail closed before a connection is admitted",
  async (name) => {
    expect(await scenario(name)).toMatchObject({
      requests: ["https://public.example.test/data"],
      dnsLookups: 1,
      allAnswersRequested: true,
      connections: 0,
      error: "public.example.test resolves to a private network address.",
    });
  },
);

test("DNS errors fail closed without admitting a connection", async () => {
  expect(await scenario("dns-error")).toMatchObject({
    dnsLookups: 1,
    allAnswersRequested: true,
    connections: 0,
    error: "DNS unavailable.",
  });
});

test("a redirect to a private address is returned without making another request", async () => {
  expect(await scenario("private-redirect")).toMatchObject({
    requests: ["https://public.example.test/data"],
    connections: 1,
    status: 302,
    ok: false,
    headers: { location: "https://127.0.0.1/private" },
    body: "Moved",
  });
});

test("a multibyte response at the exact byte limit is returned whole", async () => {
  expect(await scenario("exact-limit")).toMatchObject({
    status: 200,
    ok: true,
    destroyed: false,
    bodyBytes: interfaceRunLimits.fetchBytes,
    bodyCharacters: interfaceRunLimits.fetchBytes / 2,
  });
});

test("one byte beyond the response limit destroys the request instead of returning a partial body", async () => {
  expect(await scenario("excess-limit")).toMatchObject({
    destroyed: true,
    error: `The response is larger than ${interfaceRunLimits.fetchBytes / 1_000_000} MB.`,
  });
});

test("a timed-out request is destroyed and rejects without a response", async () => {
  expect(await scenario("timeout")).toMatchObject({
    timeout: interfaceRunLimits.fetchTimeoutMs,
    destroyed: true,
    error: "The web request timed out.",
  });
});

test("a failed response stream rejects instead of returning its partial body", async () => {
  expect(await scenario("stream-error")).toMatchObject({
    connections: 1,
    error: "Response stream failed.",
  });
});
