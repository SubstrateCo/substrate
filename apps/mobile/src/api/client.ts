import type { AppType } from "@substrate/server/api";

import { onlineManager } from "@tanstack/react-query";

import { Platform } from "react-native";

import { authClient } from "./auth-client";
import { mobileCompatibility } from "./compatibility";
import { apiURL, mobileOrigin } from "./config";
import { createAuthenticatedFetch } from "./transport";
import { hc } from "hono/client";

const unauthorized = new Set<() => void>();
export function onUnauthorized(callback: () => void) {
  unauthorized.add(callback);
  return () => {
    unauthorized.delete(callback);
  };
}

export const authenticatedFetch = createAuthenticatedFetch({
  baseURL: apiURL,
  native: Platform.OS !== "web",
  origin: mobileOrigin,
  getCookie: () => authClient.getCookie(),
  isOnline: () => onlineManager.isOnline(),
  fetch: mobileCompatibility.fetch,
  onUnauthorized: () => {
    for (const callback of unauthorized) callback();
  },
});

const createApi = (fetch: typeof globalThis.fetch = authenticatedFetch) =>
  hc<AppType>(apiURL, { fetch });
export const api = createApi().api.mobile;
