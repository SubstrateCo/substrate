import {
  deviceSessionHeader,
  tunnelPath,
  tunnelRequestHeaders,
  deviceDescriptor,
  deviceHttpV1,
  type deviceOAuthCallbackQuery,
} from "@substrate/contracts/device-api";
import { publicFailure } from "@substrate/contracts/result";

import { respond } from "../../../shared/http";
import type { DeviceService } from "../service";
import type { RelayTunnel } from "./hub";
import { upgradeWebSocket } from "@hono/bun";
import type { Context } from "hono";
import { z } from "zod";

export const oauthCallbackHeaders = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
};

/** Upgrade details and raw HTTP streaming stay at the transport boundary. */
export function tunnelUpgrade(service: DeviceService) {
  return async (c: Context) => {
    const result = await service.tunnel(c.req.raw.headers);
    if (!result.success) return respond(c, result);
    let tunnel: RelayTunnel | undefined;
    return upgradeWebSocket(() => ({
      onOpen(_event, socket) {
        tunnel = service.relayHub.open(
          result.data.deviceId,
          result.data.runtimeEpoch,
          result.data.generation,
          {
            send: (data) => socket.send(data),
            close: (code, reason) => socket.close(code, reason),
          },
          result.data.expiresAt,
        );
      },
      onMessage(event) {
        if (tunnel) service.relayHub.message(tunnel, event.data);
      },
      onClose() {
        if (tunnel) service.relayHub.close(tunnel);
      },
      onError() {
        if (tunnel) service.relayHub.close(tunnel);
      },
    }))(c, async () => {});
  };
}

export async function relayResponse(
  c: Context,
  service: DeviceService,
  userId: string,
  deviceId: string,
) {
  const allowed = await service.relay(userId, deviceId);
  if (!allowed.success) return respond(c, allowed);
  const url = new URL(c.req.raw.url);
  const prefix = `/api/v1/devices/${deviceId}/relay`;
  const path = tunnelPath.safeParse(url.pathname.slice(prefix.length) + url.search);
  if (!path.success) return respond(c, publicFailure("INVALID_INPUT", "Invalid Device API path."));
  // Deliberate allowlist: no platform cookie, Origin, CSRF, session or forwarding headers.
  const headers: Record<string, string> = {};
  const authorization =
    c.req.raw.headers.get(deviceSessionHeader) ?? c.req.raw.headers.get("authorization");
  if (authorization) headers.authorization = authorization;
  for (const key of ["content-type", "accept"]) {
    const value = c.req.raw.headers.get(key);
    if (value) headers[key] = value;
  }
  const safeHeaders = tunnelRequestHeaders.safeParse(headers);
  if (!safeHeaders.success)
    return respond(c, publicFailure("INVALID_INPUT", "Invalid Device API headers."));
  return service.relayHub.proxy(
    deviceId,
    allowed.data.runtimeEpoch,
    c.req.raw,
    path.data,
    safeHeaders.data,
  );
}

export async function oauthCallbackResponse(
  c: Context,
  service: DeviceService,
  userId: string,
  input: z.output<typeof deviceOAuthCallbackQuery>,
) {
  const failed = (status: 400 | 502 = 502) =>
    c.json({ error: "Device sign-in could not be completed." }, status, oauthCallbackHeaders);
  try {
    const allowed = await service.relay(userId, input.deviceId);
    if (!allowed.success) return failed(400);
    const send = (path: string, body?: z.core.util.JSONType, token?: string) => {
      const headers: Record<string, string> = {};
      if (body !== undefined) headers["content-type"] = "application/json";
      if (token) headers.authorization = `Bearer ${token}`;
      return service.relayHub.proxy(
        input.deviceId,
        allowed.data.runtimeEpoch,
        new Request(`http://device.invalid${path}`, {
          method: body === undefined ? "GET" : "POST",
          signal: c.req.raw.signal,
          body: body === undefined ? undefined : JSON.stringify(body),
        }),
        path,
        headers,
      );
    };
    // Even this server-mediated redemption verifies the pinned device before minting a grant.
    const descriptorResponse = await send("/v1/descriptor");
    if (!descriptorResponse.ok) {
      await descriptorResponse.body?.cancel();
      return failed();
    }
    const descriptor = deviceDescriptor.safeParse(await descriptorResponse.json());
    if (
      !descriptor.success ||
      descriptor.data.deviceId !== input.deviceId ||
      descriptor.data.protocolVersion !== 1
    )
      return failed();
    const clientPublicKeyThumbprint = Buffer.from(
      crypto.getRandomValues(new Uint8Array(32)),
    ).toString("base64url");
    const grant = await service.connectGrant(userId, input.deviceId, {
      organizationIds: [input.organizationId],
      clientPublicKeyThumbprint,
    });
    if (!grant.success) return failed();
    const redemption = await send("/v1/auth/redeem", {
      kind: "connect-grant",
      grant: grant.data.grant,
      clientPublicKeyThumbprint,
    });
    if (!redemption.ok) {
      await redemption.body?.cancel();
      return failed();
    }
    const session = z.object({ token: z.string() }).parse(await redemption.json());
    const response = await send(
      "/v1/mcpOAuthComplete",
      deviceHttpV1.mcpOAuthComplete.input.parse({
        organizationId: input.organizationId,
        challengeId: input.challengeId,
        code: input.code,
        state: input.state,
        iss: input.iss,
      }),
      session.token,
    );
    if (!response.ok) {
      await response.body?.cancel();
      return failed(response.status === 400 ? 400 : 502);
    }
    await response.body?.cancel();
    return c.html(
      "<!doctype html><title>Substrate</title><h1>Sign-in finished</h1><p>You can close this tab and return to Substrate.</p>",
      200,
      oauthCallbackHeaders,
    );
  } catch {
    return failed();
  }
}
