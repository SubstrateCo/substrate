import { requestPage } from "./page-request";
import { expect, test } from "bun:test";
import { createServer, type Server } from "node:http";
import { z } from "zod";

const tcpAddress = z.object({ port: z.int().positive() });

async function listen(server: Server) {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return tcpAddress.parse(server.address());
}

test("metadata transport pins the checked address, sends no credentials, and bounds HTML", async () => {
  let headers: Record<string, string | string[] | undefined> = {};
  const server = createServer((request, response) => {
    headers = request.headers;
    response.writeHead(200, { "content-type": "text/html" });
    response.end(`<title>Public title</title>${"x".repeat(512 * 1024)}`);
  });
  try {
    const address = await listen(server);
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
    if (request.url === "/partial") {
      response.writeHead(206, {
        "content-type": "application/json",
        "content-range": "bytes 0-12/100",
      });
      response.end('{"title":"A"}');
      return;
    }
    response.writeHead(200, { "content-type": "application/json; charset=utf-8" });
    if (request.url === "/valid") response.end(JSON.stringify({ title: "Video title" }));
    else if (request.url === "/prefix")
      response.end('{"title":"Incomplete"}'.padEnd(256 * 1024) + "trailing data");
    else if (request.url === "/oversized")
      response.end(JSON.stringify({ title: "x".repeat(512 * 1024) }));
    else response.end("{invalid");
  });
  try {
    const address = await listen(server);
    for (const path of ["/valid", "/invalid", "/oversized", "/prefix", "/partial"]) {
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
