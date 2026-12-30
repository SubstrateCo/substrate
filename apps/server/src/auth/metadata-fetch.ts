import {
  pinnedRequestOptions,
  type PublicTarget,
  type ResolveAddresses,
  resolvePublicUrl,
} from "../v1/links/public-url";
import type { ClientMetadataResourceFetch } from "@better-auth/oauth-provider";
import { Data, Effect } from "effect";
import * as http from "node:http";
import * as https from "node:https";

const maxBytes = 64 * 1024;
const timeoutMs = 5000;
const jsonType = /^application\/(?:[-\w.]+\+)?json\s*(?:;|$)/i;
// The CIMD plugin sends Accept and its revalidation headers; nothing else leaves the server.
const forwardedHeaders = ["accept", "if-none-match", "if-modified-since"];

class MetadataRequestError extends Data.TaggedError("MetadataRequestError")<{ cause: Error }> {}

/**
 * Requests a JSON document from the checked address and keeps the original host for HTTP and TLS
 * verification. A redirect, a JSON response of another type, or a body over the cap rejects.
 * Other statuses come back without a body, so the caller can tell 304 and 5xx apart.
 */
export async function requestMetadata(
  target: PublicTarget,
  headers: Headers,
  signal: AbortSignal,
): Promise<Response> {
  const fetch = Effect.callback<Response, MetadataRequestError>((resume) => {
    const reject = (cause: Error) => resume(Effect.fail(new MetadataRequestError({ cause })));
    const request = target.url.protocol === "https:" ? https.request : http.request;
    const outgoing = request(
      target.url,
      {
        method: "GET",
        ...pinnedRequestOptions(target, signal),
        headers: {
          ...Object.fromEntries(
            forwardedHeaders.flatMap((name) => {
              const value = headers.get(name);
              return value === null ? [] : [[name, value]];
            }),
          ),
          "accept-encoding": "identity",
          "user-agent": "Substrate-OAuth/1.0",
        },
      },
      (response) => {
        response.on("error", reject);
        const status = response.statusCode ?? 0;
        const responseHeaders = new Headers();
        for (const [name, value] of Object.entries(response.headers))
          for (const item of [value ?? []].flat()) responseHeaders.append(name, item);
        const fail = (message: string) => {
          response.destroy();
          reject(new TypeError(message));
        };
        if (status >= 300 && status < 400 && status !== 304)
          return fail("Metadata redirects are refused.");
        if (status !== 200) {
          response.destroy();
          resume(Effect.sync(() => new Response(null, { status, headers: responseHeaders })));
          return;
        }
        if (!jsonType.test(response.headers["content-type"] ?? ""))
          return fail("Metadata must be JSON.");
        if (!["", "identity"].includes(response.headers["content-encoding"] ?? ""))
          return fail("Metadata must not be compressed.");
        if (Number(response.headers["content-length"]) > maxBytes)
          return fail("Metadata is too large.");
        const chunks: Buffer[] = [];
        let length = 0;
        response.on("data", (chunk: Buffer) => {
          length += chunk.length;
          if (length > maxBytes) return fail("Metadata is too large.");
          chunks.push(chunk);
        });
        response.once("end", () => {
          if (length > maxBytes) return;
          const body = Buffer.concat(chunks, length);
          resume(Effect.succeed(new Response(body, { status, headers: responseHeaders })));
        });
      },
    );
    outgoing.on("error", reject);
    outgoing.end();
    return Effect.sync(() => {
      outgoing.destroy();
    });
  });
  try {
    return await Effect.runPromise(fetch, { signal });
  } catch (error) {
    signal.throwIfAborted();
    throw error instanceof MetadataRequestError ? error.cause : error;
  }
}

/**
 * The fetch transport of the CIMD plugin. It accepts only HTTPS GET requests to a host name whose
 * every DNS answer is a public address (`isPublicAddress`, which rejects private, loopback,
 * link-local, CGNAT, metadata, IPv4-mapped and other special ranges), then connects to the
 * address it checked, so DNS cannot change between the check and the connection.
 */
export function createMetadataFetch(resolve?: ResolveAddresses): ClientMetadataResourceFetch {
  return async (input, init) => {
    const request = new Request(input, init);
    if (request.method !== "GET") throw new TypeError("Metadata requests use GET.");
    if (new URL(request.url).protocol !== "https:")
      throw new TypeError("Metadata requests use HTTPS.");
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(timeoutMs)]);
    const target = await resolvePublicUrl(request.url, resolve, signal);
    signal.throwIfAborted();
    if (!target) throw new TypeError("Metadata host is not public.");
    return requestMetadata(target, request.headers, signal);
  };
}
