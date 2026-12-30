import { createMetadataFetch, requestMetadata } from "./metadata-fetch";
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { createServer, type IncomingHttpHeaders } from "node:http";
import * as https from "node:https";
import { isIP } from "node:net";

const documentUrl = "https://client.example.com/oauth/client.json";

test.each(["deadline", "inherited cancellation"] as const)(
  "metadata %s stops pending DNS without a late request",
  async (source) => {
    const controller = new AbortController();
    const timeout = spyOn(AbortSignal, "timeout").mockReturnValue(
      source === "deadline" ? controller.signal : new AbortController().signal,
    );
    const outgoing = spyOn(https, "request");
    const addresses = Promise.withResolvers<{ address: string; family: number }[]>();
    const fetch = createMetadataFetch(() => addresses.promise);
    const input =
      source === "inherited cancellation"
        ? new Request(documentUrl, { signal: controller.signal })
        : documentUrl;
    const result = Promise.resolve(fetch(input));
    const reason = new Error("cancel pending metadata DNS");
    try {
      controller.abort(reason);
      // The caller must settle before the resolver does.
      const settled = await Promise.race([
        result.then(
          () => "response",
          (error: Error) => error,
        ),
        new Promise((resolve) => setImmediate(() => resolve("still pending"))),
      ]);
      expect(settled).toBe(reason);
      expect(timeout).toHaveBeenCalledWith(5000);
      addresses.resolve([{ address: "93.184.216.34", family: 4 }]);
      await new Promise((resolve) => setImmediate(resolve));
      expect(outgoing).not.toHaveBeenCalled();
    } finally {
      addresses.resolve([]);
      await result.catch(() => {});
      timeout.mockRestore();
      outgoing.mockRestore();
    }
  },
);

describe("address checks", () => {
  const resolvingTo =
    (...addresses: string[]) =>
    async () =>
      addresses.map((address) => ({ address, family: isIP(address) }));

  test.each([
    ["private 10/8", "10.1.2.3"],
    ["private 172.16/12", "172.20.0.1"],
    ["private 192.168/16", "192.168.1.10"],
    ["loopback", "127.0.0.1"],
    ["unspecified", "0.0.0.0"],
    ["link-local and cloud metadata", "169.254.169.254"],
    ["Azure metadata", "168.63.129.16"],
    ["CGNAT", "100.64.0.1"],
    ["benchmarking", "198.18.0.1"],
    ["multicast", "224.0.0.1"],
    ["IPv6 loopback", "::1"],
    ["IPv6 link-local", "fe80::1"],
    ["IPv6 unique local", "fd00::1"],
    ["IPv4-mapped loopback", "::ffff:127.0.0.1"],
    ["IPv4-mapped private", "::ffff:10.0.0.1"],
    ["NAT64 of a private address", "64:ff9b::a00:1"],
    ["6to4", "2002:a00:1::1"],
    ["IPv6 documentation", "2001:db8::1"],
  ])("refuses a host that resolves to %s (%s)", async (_range, address) => {
    const fetch = createMetadataFetch(resolvingTo(address));
    expect(fetch(documentUrl)).rejects.toThrow("Metadata host is not public.");
  });

  test("refuses a host when any one of its addresses is not public", async () => {
    const fetch = createMetadataFetch(resolvingTo("93.184.216.34", "10.0.0.1"));
    expect(fetch(documentUrl)).rejects.toThrow("Metadata host is not public.");
  });

  test.each([
    ["plain HTTP", "http://client.example.com/client.json", "Metadata requests use HTTPS."],
    ["an IP literal", "https://93.184.216.34/client.json", "Metadata host is not public."],
    ["a local name", "https://metadata.internal/client.json", "Metadata host is not public."],
    ["a port", "https://client.example.com:8443/client.json", "Metadata host is not public."],
  ])("refuses %s without a DNS lookup", async (_case, url, message) => {
    let lookups = 0;
    const fetch = createMetadataFetch(async () => {
      lookups++;
      return [{ address: "93.184.216.34", family: 4 }];
    });
    expect(fetch(url)).rejects.toThrow(message);
    expect(lookups).toBe(0);
  });

  test("refuses methods other than GET", async () => {
    const fetch = createMetadataFetch(resolvingTo("93.184.216.34"));
    expect(fetch(documentUrl, { method: "POST" })).rejects.toThrow("Metadata requests use GET.");
  });
});

describe("pinned request", () => {
  let received: IncomingHttpHeaders = {};
  const server = createServer((request, response) => {
    received = request.headers;
    switch (request.url ?? "") {
      case "/client.json":
        return response
          .writeHead(200, { "content-type": "application/json; charset=utf-8", etag: '"v1"' })
          .end(JSON.stringify({ client_id: documentUrl }));
      case "/jwks.json":
        return response
          .writeHead(200, { "content-type": "application/jwk-set+json" })
          .end('{"keys":[]}');
      case "/moved":
        return response.writeHead(302, { location: "http://169.254.169.254/" }).end();
      case "/html":
        return response.writeHead(200, { "content-type": "text/html" }).end("<p>no</p>");
      case "/large":
        return response
          .writeHead(200, { "content-type": "application/json" })
          .end(`"${"x".repeat(64 * 1024)}"`);
      case "/chunked":
        response.writeHead(200, { "content-type": "application/json" });
        response.write("x".repeat(64 * 1024));
        response.write("x");
        return;
      case "/unchanged":
        return response.writeHead(304, { etag: '"v1"' }).end();
      case "/unavailable":
        return response.writeHead(503, { "content-type": "application/json" }).end("{}");
      case "/hang":
        return;
      case "/partial":
        response.writeHead(200, { "content-type": "application/json" });
        response.write('{"client_id":');
        return;
      default:
        return response.writeHead(404).end();
    }
  });
  let port = 0;
  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    // oxlint-disable-next-line deslop/no-runtime-typeof -- Node returns a path for pipe servers and AddressInfo for this TCP listener.
    if (!address || typeof address === "string") throw new Error("Missing test port");
    port = address.port;
  });
  afterAll(() => {
    server.closeAllConnections();
    server.close();
  });
  const request = (path: string, headers = new Headers(), signal = AbortSignal.timeout(2000)) =>
    requestMetadata(
      {
        url: new URL(`http://does-not-resolve.invalid:${port}${path}`),
        address: { address: "127.0.0.1", family: 4 },
      },
      headers,
      signal,
    );

  test("connects to the checked address, keeps the host and forwards only metadata headers", async () => {
    const response = await request(
      "/client.json",
      new Headers({
        accept: "application/json",
        "if-none-match": '"v0"',
        cookie: "session=secret",
        authorization: "Bearer secret",
      }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("etag")).toBe('"v1"');
    expect(await response.json()).toEqual({ client_id: documentUrl });
    expect(received.host).toBe(`does-not-resolve.invalid:${port}`);
    expect(received.accept).toBe("application/json");
    expect(received["if-none-match"]).toBe('"v0"');
    expect(received.cookie).toBeUndefined();
    expect(received.authorization).toBeUndefined();
    expect(received["accept-encoding"]).toBe("identity");
  });

  test("accepts JSON media types such as a JWK set", async () => {
    expect(await (await request("/jwks.json")).json()).toEqual({ keys: [] });
  });

  test("refuses redirects instead of following them", async () => {
    expect(request("/moved")).rejects.toThrow("Metadata redirects are refused.");
  });

  test("refuses a document that is not JSON", async () => {
    expect(request("/html")).rejects.toThrow("Metadata must be JSON.");
  });

  test("refuses a body over 64 KiB", async () => {
    expect(request("/large")).rejects.toThrow("Metadata is too large.");
  });

  test("stops a chunked body over 64 KiB without waiting for EOF", async () => {
    await expect(request("/chunked")).rejects.toThrow("Metadata is too large.");
  });

  test("passes revalidation and server errors through without a body", async () => {
    const unchanged = await request("/unchanged");
    expect(unchanged.status).toBe(304);
    expect(unchanged.body).toBeNull();
    const unavailable = await request("/unavailable");
    expect(unavailable.status).toBe(503);
    expect(unavailable.body).toBeNull();
  });

  test("stops at the deadline", async () => {
    expect(request("/hang", new Headers(), AbortSignal.timeout(50))).rejects.toThrow();
  });

  test("preserves the cancellation reason while waiting for a partial document", async () => {
    const signal = AbortSignal.timeout(100);
    const result = await request("/partial", new Headers(), signal).catch((error: Error) => error);
    expect(result).toBe(signal.reason);
  });
});
