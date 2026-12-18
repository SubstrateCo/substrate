import {
  apiProtocol,
  apiProtocolHeader,
  isProductApiPath,
} from "@substrate/contracts/compatibility";

import { recordTracedUrl } from "./dep-trace";
import type { APIRequestContext } from "@playwright/test";

/** Test setup is also a client. Keep protocol metadata off signed storage uploads. */
export function protocolRequest(request: APIRequestContext): APIRequestContext {
  const origin = new URL(process.env.PLAYWRIGHT_API_URL!).origin;
  const stamp = (url: string, options: Parameters<APIRequestContext["get"]>[1]) => {
    const address = new URL(url, origin);
    if (address.origin === origin) recordTracedUrl(address.pathname);
    if (address.origin !== origin || !isProductApiPath(address.pathname)) return options;
    return {
      ...options,
      headers: { ...options?.headers, [apiProtocolHeader]: String(apiProtocol) },
    };
  };
  return {
    get: (url, options) => request.get(url, stamp(url, options)),
    post: (url, options) => request.post(url, stamp(url, options)),
    put: (url, options) => request.put(url, stamp(url, options)),
    patch: (url, options) => request.patch(url, stamp(url, options)),
    delete: (url, options) => request.delete(url, stamp(url, options)),
    head: (url, options) => request.head(url, stamp(url, options)),
    fetch: request.fetch.bind(request),
    dispose: request.dispose.bind(request),
    storageState: request.storageState.bind(request),
    addCookies: request.addCookies.bind(request),
    clearCookies: request.clearCookies.bind(request),
    cookies: request.cookies.bind(request),
    tracing: request.tracing,
    [Symbol.asyncDispose]: request[Symbol.asyncDispose].bind(request),
  };
}
