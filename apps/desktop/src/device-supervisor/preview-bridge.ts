import { previewFrame, previewOptions, type PreviewCapture } from "@substrate/contracts/interfaces";

import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { z } from "zod";

const maxBody = 1024 * 1024;

/** Per-child capability. The server binds only loopback and outlives no owning shell. */
export async function createPreviewBridge(capture: PreviewCapture) {
  const token = randomBytes(32).toString("base64url");
  let host = "";
  let closed = false;
  const server = createServer(async (request, response) => {
    const reject = (status: number) => {
      response.writeHead(status, { connection: "close" }).end();
    };
    if (closed) return reject(503);
    if (request.headers.host !== host) return reject(403);
    const authorization = Buffer.from(request.headers.authorization ?? "");
    const expected = Buffer.from(`Bearer ${token}`);
    if (authorization.length !== expected.length || !timingSafeEqual(authorization, expected))
      return reject(401);
    if (request.method !== "POST" || request.url !== "/capture") return reject(404);
    if (request.headers["content-type"] !== "application/json") return reject(415);
    if (request.headers.origin) return reject(403);
    const chunks: Buffer[] = [];
    let size = 0;
    let input;
    try {
      for await (const chunk of request) {
        const buffer = Buffer.from(chunk);
        size += buffer.length;
        if (size > maxBody) return reject(413);
        chunks.push(buffer);
      }
      input = previewOptions.strict().parse(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    } catch {
      return reject(400);
    }
    try {
      const frame = previewFrame.parse(await capture(input));
      if (!response.destroyed)
        response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(frame));
    } catch {
      if (!response.destroyed) reject(503);
    }
  });
  server.requestTimeout = 15_000;
  server.headersTimeout = 5_000;
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const address = z.object({ port: z.number().int().positive() }).parse(server.address());
  host = `127.0.0.1:${address.port}`;
  return {
    url: `http://${host}/capture`,
    token,
    close: async () => {
      if (closed) return;
      closed = true;
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections();
      });
    },
  };
}
