import { requestPage } from "./page-request";
import { expect, test } from "bun:test";
import { createServer } from "node:http";

test("metadata transport pins the checked address, sends no credentials, and bounds HTML", async () => {
  let headers: Record<string, string | string[] | undefined> = {};
  const server = createServer((request, response) => {
    headers = request.headers;
    response.writeHead(200, { "content-type": "text/html" });
    response.end(`<title>Public title</title>${"x".repeat(512 * 1024)}`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    // oxlint-disable-next-line deslop/no-runtime-typeof -- Node returns a path for pipe servers and AddressInfo for this TCP listener.
    if (!address || typeof address === "string") throw new Error("Missing test port");
    const result = await requestPage(
      {
        url: new URL(`http://does-not-resolve.invalid:${address.port}/page`),
        address: { address: "127.0.0.1", family: 4 },
      },
      AbortSignal.timeout(2000),
    );
    expect(result.status).toBe(200);
    expect(result.html).toStartWith("<title>Public title</title>");
    expect(Buffer.byteLength(result.html ?? "")).toBeLessThanOrEqual(256 * 1024);
    expect(headers.host).toBe(`does-not-resolve.invalid:${address.port}`);
    expect(headers.cookie).toBeUndefined();
    expect(headers.authorization).toBeUndefined();
    expect(headers["accept-encoding"]).toBe("identity");
    expect(headers.range).toBe("bytes=0-262143");
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

test("metadata transport reads JSON but rejects malformed and oversized metadata", async () => {
  const server = createServer((request, response) => {
    response.writeHead(200, { "content-type": "application/json; charset=utf-8" });
    if (request.url === "/valid") response.end(JSON.stringify({ title: "Video title" }));
    else if (request.url === "/oversized")
      response.end(JSON.stringify({ title: "x".repeat(512 * 1024) }));
    else response.end("{invalid");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    // oxlint-disable-next-line deslop/no-runtime-typeof -- Node returns a path for pipe servers and AddressInfo for this TCP listener.
    if (!address || typeof address === "string") throw new Error("Missing test port");
    for (const path of ["/valid", "/invalid", "/oversized"]) {
      const result = await requestPage(
        {
          url: new URL(`http://does-not-resolve.invalid:${address.port}${path}`),
          address: { address: "127.0.0.1", family: 4 },
        },
        AbortSignal.timeout(2000),
      );
      expect(result.json).toEqual(path === "/valid" ? { title: "Video title" } : undefined);
      expect(result.html).toBeUndefined();
    }
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
