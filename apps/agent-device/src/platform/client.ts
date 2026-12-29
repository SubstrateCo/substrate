import { apiProtocol, apiProtocolHeader } from "@substrate/contracts/compatibility";
import { deviceCredentialOutput, runtimeEpochHeader } from "@substrate/contracts/device-api";

import { DeviceError } from "../errors.ts";
import type { PairedState } from "../storage/state.ts";
import { Effect } from "effect";
import { z } from "zod";

export function platformOrigin(input: string) {
  const url = new URL(input);
  if (
    url.username ||
    url.password ||
    (url.protocol !== "https:" &&
      !(url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)))
  )
    throw new Error("Platform requires HTTPS or loopback HTTP.");
  return url.origin;
}
const envelope = z.discriminatedUnion("success", [
  z.object({ success: z.literal(true), data: z.unknown() }),
  z.object({
    success: z.literal(false),
    error: z.object({ code: z.string(), message: z.string().optional() }),
  }),
]);

export function createPlatformClient(options: {
  state: PairedState;
  save(state: PairedState): Promise<void>;
  onFenced(): void;
  onCredentialsChanged?(): void;
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
}) {
  const origin = platformOrigin(options.state.platformOrigin);
  const transport = options.fetch ?? fetch;
  let state = options.state;
  let revoked = false;
  let rotating: Promise<void> | undefined;
  const fence = () => {
    if (!revoked) {
      revoked = true;
      options.onFenced();
    }
  };
  async function refresh() {
    if (revoked) throw new DeviceError({ code: "REVOKED", message: "Device is stopped." });
    if (rotating) return rotating;
    rotating = (async () => {
      const response = await transport(`${origin}/api/v1/devices/credentials/refresh`, {
        method: "POST",
        headers: { "content-type": "application/json", [apiProtocolHeader]: String(apiProtocol) },
        body: JSON.stringify({ deviceRefreshToken: state.credentials.deviceRefreshToken }),
        redirect: "error",
        signal: AbortSignal.timeout(30_000),
      });
      if (response.status === 401 || response.status === 403 || response.status === 404) {
        fence();
        throw new DeviceError({ code: "REVOKED", message: "Device credential revoked." });
      }
      const body = envelope.parse(await response.json());
      if (!response.ok || !body.success)
        throw new DeviceError({
          code: "REFRESH_FAILED",
          message: "Could not refresh device credential.",
        });
      const credentials = deviceCredentialOutput.parse(body.data);
      if (
        credentials.deviceId !== state.credentials.deviceId ||
        credentials.userId !== state.userId ||
        JSON.stringify(credentials.connectGrantPublicKey) !==
          JSON.stringify(state.credentials.connectGrantPublicKey)
      ) {
        fence();
        throw new DeviceError({
          code: "BINDING_CHANGED",
          message: "Device credential binding changed.",
        });
      }
      const epochChanged = credentials.runtimeEpoch !== state.credentials.runtimeEpoch;
      const next = { ...state, credentials };
      await options.save(next);
      state = next;
      if (epochChanged) {
        fence();
        throw new DeviceError({
          code: "RUNTIME_FENCED",
          message: "Runtime epoch changed; restart required.",
        });
      }
      options.onCredentialsChanged?.();
    })().finally(() => {
      rotating = undefined;
    });
    return rotating;
  }
  async function fetchAPI(input: string, init: RequestInit = {}) {
    if (new URL(input).origin !== origin) throw new Error("Credential origin mismatch.");
    if (revoked) throw new DeviceError({ code: "REVOKED", message: "Device is revoked." });
    if (rotating) await rotating;
    else if (Date.parse(state.credentials.accessExpiresAt) <= Date.now() + 30_000) await refresh();
    const request = () => {
      if (revoked) throw new DeviceError({ code: "REVOKED", message: "Device is stopped." });
      const headers = new Headers(init.headers);
      headers.set(apiProtocolHeader, String(apiProtocol));
      headers.set("authorization", `Bearer ${state.credentials.deviceAccessToken}`);
      headers.set(runtimeEpochHeader, String(state.credentials.runtimeEpoch));
      return transport(input, {
        ...init,
        headers,
        redirect: "error",
        signal: init.signal ?? AbortSignal.timeout(30_000),
      });
    };
    let response = await request();
    if (response.status === 401) {
      await response.body?.cancel();
      await refresh();
      response = await request();
    }
    if (response.status === 401) fence();
    if (response.status === 403) {
      const me = await transport(`${origin}/api/v1/devices/me`, {
        headers: {
          [apiProtocolHeader]: String(apiProtocol),
          authorization: `Bearer ${state.credentials.deviceAccessToken}`,
          [runtimeEpochHeader]: String(state.credentials.runtimeEpoch),
        },
        redirect: "error",
        signal: AbortSignal.timeout(30_000),
      });
      await me.body?.cancel();
      if (me.status === 401 || me.status === 403 || me.status === 404) fence();
    }
    return response;
  }
  const call = async <S extends z.ZodType>(
    path: string,
    schema: S,
    body?: z.core.util.JSONType,
    method = body === undefined ? "GET" : "POST",
  ): Promise<z.output<S>> => {
    const response = await fetchAPI(new URL(`/api/v1${path}`, origin).href, {
      method,
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const value = envelope.parse(await response.json());
    if (!response.ok || !value.success)
      throw new DeviceError({
        code: value.success ? "HTTP_ERROR" : value.error.code,
        message: value.success
          ? "Platform request failed."
          : (value.error.message ?? "Platform request failed."),
      });
    return schema.parse(value.data);
  };
  return {
    async close() {
      revoked = true;
      await rotating?.catch(() => undefined);
    },
    fetchAPI,
    call,
    refresh: Effect.tryPromise({
      try: refresh,
      catch: (cause) =>
        cause instanceof DeviceError
          ? cause
          : new DeviceError({
              code: "REFRESH_FAILED",
              message: "Could not refresh device credential.",
            }),
    }),
    state: () => state,
    active: () => !revoked,
    fence,
  };
}
export type PlatformClient = ReturnType<typeof createPlatformClient>;
