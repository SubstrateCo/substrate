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
}): DeviceTransport {
  const url = new URL(options.origin);
  const unsupportedProtocol = !["https:", "http:"].includes(url.protocol);
  const credentials = url.username || url.password;
  const suffix = url.search || url.hash;
  if (unsupportedProtocol || credentials || suffix)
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
            credentials: "omit",
            redirect: "error",
            signal: init.signal ? AbortSignal.any([signal, init.signal]) : signal,
          };
          return fetchRequest(new Request(new URL(path, origin), requestInit), requestInit);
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
