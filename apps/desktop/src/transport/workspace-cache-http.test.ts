import { desktopAPITransport } from "./api-transport.ts";
import { createWorkspaceCacheTransport } from "./workspace-cache.ts";
import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("native HTTP transport revalidates bytes after authorization and drops revoked data", async () => {
  let allowed = true;
  let revision = 0;
  let sessionData = 0;
  const requests: {
    cookie: string | null;
    validator: string | null;
    status: number;
    bytes: number;
  }[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const body = JSON.stringify({ messages: [{ id: "one", text: `revision-${revision}` }] });
      const etag = `"${createHash("sha256").update(body).digest("hex")}"`;
      const validator = request.headers.get("if-none-match");
      const authorizedStatus = validator === etag ? 304 : 200;
      const status = allowed ? authorizedStatus : 403;
      expect(request.headers.get("x-substrate-cache")).toBe("1");
      expect(request.headers.has("authorization")).toBe(false);
      requests.push({
        cookie: request.headers.get("cookie"),
        validator,
        status,
        bytes: status === 200 ? Buffer.byteLength(body) : 0,
      });
      if (status === 403) return Response.json({ error: "Access denied" }, { status });
      return new Response(status === 304 ? null : body, {
        status,
        headers: { etag, "content-type": "application/json", "set-cookie": "secret=hidden" },
      });
    },
  });
  const directory = await mkdtemp(join(tmpdir(), "substrate-cache-http-"));
  const backend = server.url.origin;
  const cache = createWorkspaceCacheTransport({
    directory,
    backend,
    cookie: () => "session=main",
  });
  const transport = desktopAPITransport({
    workspaceCache: cache,
    getCookie: () => `session=main; session_data=${sessionData}`,
    authFetch: async () => {},
  });
  const url = `${backend}/api/v1/messaging/messages?organizationId=org&conversationId=one`;
  try {
    const first = await transport(url, {
      headers: { cookie: "forged", authorization: "Bearer forged", "if-none-match": '"forged"' },
    });
    expect(await first.json()).toEqual({ messages: [{ id: "one", text: "revision-0" }] });
    expect(first.headers.has("set-cookie")).toBe(false);
    sessionData++;
    const warm = await transport(url, {});
    expect(warm.status).toBe(200);
    expect(await warm.json()).toEqual({ messages: [{ id: "one", text: "revision-0" }] });
    expect(warm.headers.has("set-cookie")).toBe(false);
    expect(requests.slice(0, 2).map(({ status }) => status)).toEqual([200, 304]);
    expect(requests[0]?.bytes).toBeGreaterThan(0);
    expect(requests[1]?.bytes).toBe(0);
    expect(cache.metrics()).toMatchObject({ validated: 1, writes: 1 });

    revision++;
    expect(await (await transport(url, {})).json()).toEqual({
      messages: [{ id: "one", text: "revision-1" }],
    });
    allowed = false;
    const denied = await transport(url, {});
    expect(denied.status).toBe(403);
    expect(await denied.json()).toEqual({ error: "Access denied" });
    expect((await cache.stats("org")).messaging).toBe(0);
    allowed = true;
    expect((await transport(url, {})).status).toBe(200);
    expect(requests.map(({ status }) => status)).toEqual([200, 304, 200, 403, 200]);
    expect(requests.at(-1)?.validator).toBeNull();
    expect(requests.map(({ cookie }) => cookie)).toEqual([
      "session=main; session_data=0",
      ...Array<string>(4).fill("session=main; session_data=1"),
    ]);
  } finally {
    await server.stop(true);
    await cache.close();
    await rm(directory, { recursive: true, force: true });
  }
});
