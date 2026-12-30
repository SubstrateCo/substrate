import { isPublicAddress as isPublicRoute } from "@substrate/contracts/urls/public-address";

import { Effect, Exit, Semaphore } from "effect";
import type { LookupAddress } from "node:dns";
import { lookup } from "node:dns/promises";
import type { IncomingHttpHeaders } from "node:http";
import { request, type RequestOptions } from "node:https";
import { isIP } from "node:net";

const MAX_BYTES = 2 * 1024 * 1024;
const TIMEOUT_MS = 15_000;
const requests = Semaphore.makeUnsafe(32);

export class ManagedMcpTransportError extends Error {
  constructor(readonly code: string) {
    super(`Managed MCP request failed (${code}).`);
    this.name = "ManagedMcpTransportError";
  }
}

export function validateEndpoint(endpoint: string): URL {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new ManagedMcpTransportError("endpoint");
  }
  const invalidAuthority = url.protocol !== "https:" || url.username || url.password;
  const invalidLocation = url.hash || url.hostname.endsWith(".") || url.href.length > 4096;
  if (invalidAuthority || invalidLocation) {
    throw new ManagedMcpTransportError("endpoint");
  }
  return url;
}

// Use public IPv4 routes only. IPv6-only and operator-private routes are not supported.
export function isPublicAddress(address: string): boolean {
  return isIP(address) === 4 && isPublicRoute(address);
}

function outboundHeaders(input: HeadersInit | undefined): Record<string, string> {
  const headers = new Headers(input);
  for (const [name, value] of headers) {
    if (
      !/^(authorization|accept|content-type|mcp-protocol-version|mcp-method|mcp-name|mcp-session-id|x-api-key|x-goog-api-key|api-key)$/.test(
        name,
      ) ||
      value.length > 8192
    ) {
      throw new ManagedMcpTransportError("header");
    }
  }
  return Object.fromEntries(headers);
}

type EgressResponse = {
  statusCode?: number;
  headers: IncomingHttpHeaders;
  destroy(): void;
  on(event: "data", listener: (chunk: Buffer) => void): void;
  on(event: "error" | "end", listener: () => void): void;
};
type EgressRequest = {
  end(body?: string): void;
  on(event: "error", listener: () => void): void;
};
type EgressDependencies = {
  lookup(hostname: string, options: { all: true; family: 4 }): Promise<LookupAddress[]>;
  request(
    url: URL,
    options: RequestOptions,
    callback: (response: EgressResponse) => void,
  ): EgressRequest;
};

function checkTimeout(signal: AbortSignal) {
  if (signal.aborted) throw new ManagedMcpTransportError("timeout");
}

export function createSafeFetch(dependencies: EgressDependencies) {
  return async function fetchPinned(
    endpoint: string,
    init: RequestInit,
    interactive = false,
  ): Promise<Response> {
    const url = validateEndpoint(endpoint);
    const method = init.method ?? "GET";
    if (!["GET", "POST", "DELETE"].includes(method)) {
      throw new ManagedMcpTransportError("method");
    }
    const headers = outboundHeaders(init.headers);
    let body: string | undefined;
    if (init.body instanceof URLSearchParams) {
      body = init.body.toString();
      // oxlint-disable-next-line deslop/no-runtime-typeof -- RequestInit boundary supports only string or URLSearchParams bodies.
    } else if (typeof init.body === "string") {
      body = init.body;
    }
    if ((init.body != null && body === undefined) || Buffer.byteLength(body ?? "") > 128 * 1024) {
      throw new ManagedMcpTransportError("request_size");
    }
    const signal = AbortSignal.any([
      AbortSignal.timeout(interactive ? 50_000 : TIMEOUT_MS),
      ...(init.signal ? [init.signal] : []),
    ]);
    checkTimeout(signal);
    if (!Effect.runSync(requests.takeIfAvailable(1))) {
      throw new ManagedMcpTransportError("concurrency");
    }
    // An interactive response owns its permit past the return of fetchPinned.
    let failStream: (() => void) | undefined;
    try {
      const lookupResult = await Effect.runPromiseExit(
        Effect.tryPromise({
          try: () => dependencies.lookup(url.hostname, { all: true, family: 4 }),
          catch: () => new ManagedMcpTransportError("network"),
        }),
        { signal },
      );
      checkTimeout(signal);
      if (Exit.isFailure(lookupResult)) throw new ManagedMcpTransportError("network");
      const addresses = lookupResult.value;
      if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) {
        throw new ManagedMcpTransportError("destination");
      }
      const pinnedAddress = addresses[0]!.address;
      return await new Promise<Response>((resolve, reject) => {
        const req = dependencies.request(
          url,
          {
            method,
            headers: { ...headers, "accept-encoding": "identity" },
            agent: false,
            family: 4,
            signal,
            // Keep the original hostname for Host, SNI and certificate verification.
            lookup: (_hostname, _options, callback) => callback(null, pinnedAddress, 4),
          },
          (response) => {
            const status = response.statusCode ?? 502;
            if (status >= 300 && status < 400) {
              response.destroy();
              reject(new ManagedMcpTransportError("redirect"));
              return;
            }
            if (
              Number(response.headers["content-length"] ?? 0) > MAX_BYTES ||
              (response.headers["content-encoding"] &&
                response.headers["content-encoding"] !== "identity")
            ) {
              response.destroy();
              reject(new ManagedMcpTransportError("response_size"));
              return;
            }
            const resultHeaders = new Headers();
            for (const [name, value] of Object.entries(response.headers)) {
              if (value !== undefined)
                resultHeaders.set(name, Array.isArray(value) ? value.join(", ") : value);
            }
            // A reverse request must reach the SDK while the POST is still open.
            if (
              interactive &&
              status === 200 &&
              resultHeaders.get("content-type")?.startsWith("text/event-stream")
            ) {
              let closed = false;
              const finish = () => {
                if (closed) return false;
                closed = true;
                if (failStream) signal.removeEventListener("abort", failStream);
                Effect.runSync(requests.release(1));
                return true;
              };
              const stream = new ReadableStream<Uint8Array>({
                start(controller) {
                  let bytes = 0;
                  const fail = () => {
                    if (!finish()) return;
                    controller.error(new ManagedMcpTransportError("stream"));
                    response.destroy();
                  };
                  failStream = fail;
                  response.on("data", (chunk) => {
                    bytes += chunk.length;
                    if (bytes > MAX_BYTES) fail();
                    else if (!closed) controller.enqueue(chunk);
                  });
                  response.on("error", fail);
                  response.on("end", () => {
                    if (finish()) controller.close();
                  });
                  signal.addEventListener("abort", fail, { once: true });
                  if (signal.aborted) fail();
                },
                cancel() {
                  if (finish()) response.destroy();
                },
              });
              resolve(new Response(stream, { status, headers: resultHeaders }));
              return;
            }
            const chunks: Buffer[] = [];
            let bytes = 0;
            response.on("data", (chunk: Buffer) => {
              bytes += chunk.length;
              if (bytes > MAX_BYTES) {
                response.destroy();
                reject(new ManagedMcpTransportError("response_size"));
              } else {
                chunks.push(chunk);
              }
            });
            response.on("error", () => reject(new ManagedMcpTransportError("network")));
            response.on("end", () => {
              resolve(
                new Response(status === 204 || status === 205 ? null : Buffer.concat(chunks), {
                  status,
                  headers: resultHeaders,
                }),
              );
            });
          },
        );
        req.on("error", () => {
          if (failStream) failStream();
          else reject(new ManagedMcpTransportError("network"));
        });
        req.end(body);
      });
    } catch (error) {
      if (error instanceof ManagedMcpTransportError) throw error;
      throw new ManagedMcpTransportError("network");
    } finally {
      if (!failStream) Effect.runSync(requests.release(1));
    }
  };
}

/** No proxy, redirect, pooled socket, or second DNS resolution can change the approved hop. */
export const safeFetch = createSafeFetch({ lookup, request });
