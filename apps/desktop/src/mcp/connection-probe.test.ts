import { probeConnection } from "./connection-probe.ts";
import { expect, test } from "bun:test";
import { z } from "zod";

const message = z.object({
  method: z.string(),
  id: z.number().optional(),
  params: z
    .object({ protocolVersion: z.string().optional(), cursor: z.string().optional() })
    .optional(),
});

for (const pageSizes of [[500], [501], [499, 2]]) {
  test(`the probe keeps the first 500 tools from pages of ${pageSizes.join(" and ")}`, async () => {
    let pages = 0;
    let index = 0;
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        if (request.method !== "POST") return new Response(null, { status: 405 });
        const { method, id, params } = message.parse(await request.json());
        if (method === "notifications/initialized") return new Response(null, { status: 202 });
        if (method === "initialize")
          return Response.json({
            jsonrpc: "2.0",
            id,
            result: {
              protocolVersion: params?.protocolVersion,
              capabilities: { tools: {} },
              serverInfo: { name: "fixture", version: "1" },
            },
          });
        if (method !== "tools/list" || (pages && params?.cursor !== String(pages)))
          return new Response(null, { status: 400 });
        const size = pageSizes[pages++];
        if (!size) return new Response(null, { status: 400 });
        const tools = Array.from({ length: size }, () => ({
          name: `tool_${index++}`,
          inputSchema: { type: "object" },
        }));
        return Response.json({ jsonrpc: "2.0", id, result: { tools, nextCursor: String(pages) } });
      },
    });
    try {
      const result = await probeConnection({
        transport: "http",
        url: server.url.href,
        headers: {},
      });
      expect(result.test).toEqual({
        status: "connected",
        serverName: "fixture",
        tools: Array.from({ length: 500 }, (_, i) => ({ name: `tool_${i}` })),
      });
      expect(pages).toBe(pageSizes.length);
    } finally {
      await server.stop(true);
    }
  });
}
