import {
  createCompatibilityFetch,
  isProductApiPath,
  type CompatibilityPolicy,
} from "@substrate/contracts/compatibility";
import { desktopInstallationHeader, desktopOrigin } from "@substrate/contracts/desktop/links";
import { workspaceCacheHeader } from "@substrate/contracts/workspace-cache";

import type { createWorkspaceCacheTransport } from "./workspace-cache.ts";

function publicAuthJSON(body: string) {
  return JSON.stringify(JSON.parse(body, (key, item) => (key === "token" ? undefined : item)));
}

type AuthFetchOptions = {
  method?: string;
  headers: Record<string, string>;
  body?: string;
  redirect: "manual";
  signal?: AbortSignal | null;
  onResponse: (context: { response: Response }) => Promise<void>;
};

/** Image previews the server lets clients keep privately for a day (D13). */
const keptPreviews = new Set([
  "/api/v1/files/attachments/messages/preview",
  "/api/v1/file-library/image",
]);

/** Versioned avatars, organization logos and project icons carry immutable cache headers. */
function isKeptPreview(url: URL) {
  if (keptPreviews.has(url.pathname)) return true;
  if (!url.pathname.startsWith("/api/v1/files/pictures/") || !url.searchParams.get("v")) {
    return false;
  }
  // Exact match for /api/v1/files/pictures/:purpose/:owner (excludes /bytes).
  const rest = url.pathname.slice("/api/v1/files/pictures/".length).split("/");
  return rest.length === 2 && rest[0]!.length > 0 && rest[1]!.length > 0;
}

export function desktopAPITransport({
  getCookie,
  authFetch,
  fetchUpstream = fetch,
  installationId,
  previewCache,
  workspaceCache,
  onIncompatible,
  blocked,
  available,
}: {
  getCookie: () => string;
  authFetch: (path: string, options: AuthFetchOptions) => Promise<object | void>;
  fetchUpstream?: (url: string, init: RequestInit) => Promise<Response>;
  installationId?: string;
  onIncompatible?: (policy: CompatibilityPolicy) => void;
  blocked?: () => CompatibilityPolicy | null;
  available?: () => boolean;
  workspaceCache?: Pick<ReturnType<typeof createWorkspaceCacheTransport>, "fetch">;
  /**
   * Node fetch has no HTTP cache, so previews go through the app session's network stack, whose
   * disk cache keeps them across restarts and which sign-out clears. `cookie` is the session token
   * alone: previews vary by cookie, and the session cache cookie changes every few minutes.
   */
  previewCache?: {
    fetch: (url: string, init: RequestInit) => Promise<Response>;
    cookie: () => string;
  };
}) {
  const compatibility = { onIncompatible, blocked };
  const upstream = createCompatibilityFetch(
    (input, init) =>
      fetchUpstream(input instanceof Request ? input.url : input.toString(), init ?? {}),
    compatibility,
  );
  const previews =
    previewCache &&
    createCompatibilityFetch(
      (input, init) =>
        previewCache.fetch(input instanceof Request ? input.url : input.toString(), init ?? {}),
      compatibility,
    );
  return async (value: string, init: RequestInit) => {
    const url = new URL(value);
    if (isProductApiPath(url.pathname) && available?.() === false && !blocked?.())
      throw new TypeError("API compatibility has not been verified.");
    const headers = new Headers(init.headers);
    headers.delete("cookie");
    headers.delete("authorization");
    headers.delete(workspaceCacheHeader);
    headers.delete("if-none-match");
    headers.delete("if-modified-since");
    headers.delete(desktopInstallationHeader);
    headers.set("origin", desktopOrigin);
    if (installationId) headers.set(desktopInstallationHeader, installationId);
    if (url.pathname.startsWith("/api/auth/")) {
      const path = url.pathname.slice("/api/auth".length);
      const accountUpdate =
        (path === "/update-user" || path === "/change-password") && init.method === "POST";
      if (path !== "/get-session" && !path.startsWith("/organization/") && !accountUpdate) {
        return new Response("Use the desktop auth bridge.", { status: 403 });
      }
      let result = new Response("Auth unavailable", { status: 502 });
      await authFetch(`${path}${url.search}`, {
        method: init.method,
        headers: Object.fromEntries(headers),
        body: init.body ? await new Response(init.body).text() : undefined,
        redirect: "manual",
        signal: init.signal,
        onResponse: async ({ response }) => {
          const responseHeaders = new Headers(response.headers);
          responseHeaders.delete("set-cookie");
          responseHeaders.delete("content-length");
          responseHeaders.delete("content-encoding");
          const body = await response.clone().text();
          result = new Response(
            body && responseHeaders.get("content-type")?.includes("application/json")
              ? publicAuthJSON(body)
              : body || null,
            {
              status: response.status,
              headers: responseHeaders,
            },
          );
        },
      });
      return result;
    }
    const keptPreview = previewCache && (init.method ?? "GET") === "GET" && isKeptPreview(url);
    // Chromium rejects a set Origin; the server checks it only on writes.
    if (keptPreview) headers.delete("origin");
    headers.set("cookie", keptPreview ? previewCache.cookie() : getCookie());
    const request = {
      ...init,
      headers,
    };
    let response: Response;
    if (keptPreview) response = await previews!(value, request);
    else if (workspaceCache) response = await workspaceCache.fetch(value, request, upstream);
    else response = await upstream(value, request);
    const responseHeaders = new Headers(response.headers);
    responseHeaders.delete("set-cookie");
    return new Response(response.body, { status: response.status, headers: responseHeaders });
  };
}
