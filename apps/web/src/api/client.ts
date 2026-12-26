import { type ApiInput, type ApiResponse, readResult } from "@substrate/contracts/http-result";
import type { AppType } from "@substrate/server/api";

import { compatibility } from "@/api/compatibility/client";
import { hc } from "hono/client";

export const createApi = (
  fetch: typeof globalThis.fetch = globalThis.fetch,
  gate: Pick<typeof compatibility, "wrap"> = compatibility,
) => hc<AppType>("/", { fetch: gate.wrap(fetch), init: { credentials: "same-origin" } });

const client = createApi();
export const api = client.api.v1;
export const desktopApi = client.desktop;
export type Api = typeof api;
export type ApiData<T> = T extends (...args: never[]) => Promise<ApiResponse<infer Data>>
  ? Data
  : never;

// Infer both sides of a pass-through request from the Hono endpoint.
export function get<Data, Result>(
  request: (input: { query: Data }, options: { init: RequestInit }) => Promise<ApiResponse<Result>>,
) {
  return ({ data, signal }: ApiInput<Data>) =>
    readResult(request({ query: data }, { init: { signal } }));
}

export function jsonRequest<Data, Result>(
  request: (input: { json: Data }, options: { init: RequestInit }) => Promise<ApiResponse<Result>>,
) {
  return ({ data, signal }: ApiInput<Data>) =>
    readResult(request({ json: data }, { init: { signal } }));
}

// These writes must finish even if the view that started them goes away.
export function mutation<Data, Result>(
  request: (input: { json: Data }) => Promise<ApiResponse<Result>>,
) {
  return ({ data }: ApiInput<Data>) => readResult(request({ json: data }));
}
