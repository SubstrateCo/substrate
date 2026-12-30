import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

export function isLoopbackRequest(request: IncomingMessage, authority: string) {
  return request.headers.host === authority && request.headers.origin === undefined;
}

export function findBearerToken(request: IncomingMessage, tokens: Iterable<string>) {
  const match = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.authorization ?? "")?.[1];
  if (!match) return;
  const candidate = Buffer.from(match);
  for (const token of tokens) {
    if (token.length === candidate.length && timingSafeEqual(Buffer.from(token), candidate))
      return token;
  }
}

export async function readBody(request: IncomingMessage, response: ServerResponse, limit: number) {
  const chunks: Buffer[] = [];
  let bytes = 0;
  // SAFETY: a request stream without setEncoding() yields Buffers.
  for await (const chunk of request as AsyncIterable<Buffer>) {
    bytes += chunk.length;
    if (bytes > limit) {
      response.writeHead(413).end();
      return;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
