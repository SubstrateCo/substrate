import { endpointSchema, hexClient } from "./hex-client.ts";
import { expect, test } from "bun:test";

test("discovery rejects unsupported protocols and invalid ports before connecting", () => {
  const endpoint = { port: 1234, token: "a".repeat(32), apiVersion: "2", pid: 1 };
  expect(endpointSchema.safeParse({ ...endpoint, port: 70000 }).success).toBe(false);
  expect(endpointSchema.safeParse({ ...endpoint, apiVersion: "1" }).success).toBe(false);
  expect(endpointSchema.safeParse({ ...endpoint, token: "a\r\ninjected" }).success).toBe(false);
});

test("the capture client scopes commands to the returned owner and handles empty cancel replies", async () => {
  const requests: { url: string; headers: Headers }[] = [];
  const server = Bun.serve({
    port: 0,
    fetch(request) {
      requests.push({ url: new URL(request.url).pathname, headers: request.headers });
      if (request.url.endsWith("/dictations"))
        return Response.json({ id: 12, ownerToken: "b".repeat(32), sampleRate: 16000 });
      if (request.url.endsWith("/finish"))
        return Response.json({ transcript: "Ship it.", durationMs: 1000 });
      return new Response(null, { status: 204 });
    },
  });
  try {
    const client = hexClient({
      port: server.port!,
      token: "a".repeat(32),
      apiVersion: "2",
      pid: 1,
    });
    const recording = await client.start();
    expect(await client.finish(recording)).toBe("Ship it.");
    await client.cancel(recording);
    expect(requests[1]?.url).toBe("/dictations/12/finish");
    expect(requests[1]?.headers.get("x-hex-dictation-token")).toBe("b".repeat(32));
    expect(requests[0]?.headers.get("authorization")).toBe(`Bearer ${"a".repeat(32)}`);
  } finally {
    await server.stop(true);
  }
});
