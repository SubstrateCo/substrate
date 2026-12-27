import { apiProtocol, apiProtocolHeader } from "@substrate/contracts/compatibility";
import { deviceSessionHeader } from "@substrate/contracts/device-api";

import { deviceError, DeviceClientError } from "./errors";
import { Effect } from "effect";

/** Both network fetch and an in-memory router consume the same Web Request. */
export interface DeviceTransport {
  readonly origin: string;
  request(path: string, init?: RequestInit): Effect.Effect<Response, DeviceClientError>;
}

export function createDeviceTransport(options: {
  origin: string;
  fetch?: (request: Request, init: RequestInit) => Response | Promise<Response>;
  relay?: boolean;
}): DeviceTransport {
  const url = new URL(options.origin);
  const unsupportedProtocol = !["https:", "http:"].includes(url.protocol);
  const insecureDirect =
    !options.relay &&
    url.protocol === "http:" &&
    !["127.0.0.1", "[::1]", "localhost"].includes(url.hostname);
  const credentials = url.username || url.password;
  const suffix = url.search || url.hash;
  const insecure = unsupportedProtocol || insecureDirect;
  const malformed = Boolean(credentials || suffix);
  if (insecure || malformed)
    throw new DeviceClientError({ code: "protocol", message: "Invalid device endpoint." });
  const origin = url.origin;
  const fetchRequest =
    options.fetch ?? ((request: Request, init: RequestInit) => globalThis.fetch(request, init));
  return {
    origin,
    request: (path, init = {}) =>
      Effect.tryPromise({
        try: async (signal) => {
          const requestInit: RequestInit = {
            ...init,
            credentials: options.relay ? "include" : "omit",
            redirect: "error",
            signal: init.signal ? AbortSignal.any([signal, init.signal]) : signal,
          };
          if (!path.startsWith("/v1/")) throw new Error("Invalid Device API path.");
          if (options.relay) {
            const headers = new Headers(requestInit.headers);
            const authorization = headers.get("authorization");
            if (authorization) {
              headers.set(deviceSessionHeader, authorization);
              headers.delete("authorization");
            }
            headers.set(apiProtocolHeader, String(apiProtocol));
            requestInit.headers = headers;
          }
          const destination = options.relay
            ? `${url.href.replace(/\/$/, "")}${path}`
            : new URL(path, origin);
          return fetchRequest(new Request(destination, requestInit), requestInit);
        },
        catch: deviceError,
      }),
  };
}

export function createRouterTransport(
  origin: string,
  router: {
    fetch(request: Request): Response | Promise<Response>;
  },
): DeviceTransport {
  return createDeviceTransport({ origin, fetch: (request) => router.fetch(request) });
}
