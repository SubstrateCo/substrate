import { endpointSchema, hexClient, transcribeHex } from "./hex-client.ts";
import { expect, test } from "bun:test";

test("discovery rejects unsupported protocols and invalid ports before connecting", () => {
  const endpoint = { port: 1234, token: "a".repeat(32), apiVersion: "2", pid: 1 };
  expect(endpointSchema.safeParse({ ...endpoint, port: 70000 }).success).toBe(false);
  expect(endpointSchema.safeParse({ ...endpoint, apiVersion: "1" }).success).toBe(false);
  expect(endpointSchema.safeParse({ ...endpoint, token: "a\r\ninjected" }).success).toBe(false);
});

test("file transcription selects an installed model, sends WAV bytes and never requests microphone capture", async () => {
  const requests: string[] = [];
  const wav = new Uint8Array([82, 73, 70, 70, 1, 2, 3, 4]);
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const url = new URL(request.url);
      requests.push(url.pathname);
      expect(request.headers.get("authorization")).toBe(`Bearer ${"a".repeat(32)}`);
      if (url.pathname === "/models")
        return Response.json([
          {
            id: "not-installed",
            installed: false,
            verified: false,
            languages: ["auto"],
            supportsLanguageDetection: true,
          },
          {
            id: "local-model",
            installed: true,
            verified: true,
            languages: ["en"],
            supportsLanguageDetection: false,
          },
        ]);
      expect(url.searchParams.get("model")).toBe("local-model");
      expect(url.searchParams.get("language")).toBe("en");
      expect(request.headers.get("content-type")).toBe("audio/wav");
      expect(new Uint8Array(await request.arrayBuffer())).toEqual(wav);
      return Response.json({ transcript: "The review is on Thursday." });
    },
  });
  try {
    expect(
      await transcribeHex(
        { port: server.port!, token: "a".repeat(32), apiVersion: "2", pid: 1 },
        wav,
        new AbortController().signal,
      ),
    ).toBe("The review is on Thursday.");
    expect(requests).toEqual(["/models", "/transcriptions"]);
  } finally {
    await server.stop(true);
  }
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
