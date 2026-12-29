import { apiProtocol, apiProtocolHeader } from "@substrate/contracts/compatibility";
import { runtimeEpochHeader, tunnelLimits } from "@substrate/contracts/device-api";

import { DeviceError } from "../errors.ts";
import type { PlatformClient } from "../platform/client.ts";
import { createTunnelDispatcher } from "./dispatch.ts";
import { Effect, Schedule } from "effect";
import WebSocket from "ws";

export const outboundTunnel = (
  client: PlatformClient,
  api: {
    fetch(request: Request): Response | Promise<Response>;
    origin: string;
  },
) =>
  Effect.suspend(() => {
    const credentials = client.state().credentials;
    const refresh =
      Date.parse(credentials.accessExpiresAt) <= Date.now() + 30_000 ? client.refresh : Effect.void;
    return refresh.pipe(
      Effect.andThen(
        Effect.callback<void, DeviceError>((resume) => {
          const state = client.state();
          const url = new URL("/api/v1/devices/me/tunnel", state.platformOrigin);
          url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
          const socket = new WebSocket(url, {
            headers: {
              [apiProtocolHeader]: String(apiProtocol),
              authorization: `Bearer ${state.credentials.deviceAccessToken}`,
              [runtimeEpochHeader]: String(state.credentials.runtimeEpoch),
            },
            handshakeTimeout: 15_000,
            maxPayload: tunnelLimits.frameBytes,
          });
          const dispatcher = createTunnelDispatcher({
            ...api,
            send: (frame) => {
              if (
                socket.readyState !== WebSocket.OPEN ||
                socket.bufferedAmount > tunnelLimits.bufferedBytes
              ) {
                socket.close(1013, "Tunnel backpressure exceeded");
                throw new Error("Tunnel backpressure exceeded.");
              }
              socket.send(JSON.stringify(frame));
            },
          });
          const fail = (code = "TUNNEL_DISCONNECTED") => {
            dispatcher.close();
            resume(Effect.fail(new DeviceError({ code, message: "Device tunnel disconnected." })));
          };
          // A new authenticated handshake bounds credential lifetime, even on a quiet tunnel.
          const expires = setTimeout(
            () => socket.close(),
            Math.max(1, Date.parse(state.credentials.accessExpiresAt) - Date.now() - 15_000),
          );
          expires.unref();
          socket.on("message", (data) => {
            try {
              let bytes: Buffer;
              if (Array.isArray(data)) bytes = Buffer.concat(data);
              else if (Buffer.isBuffer(data)) bytes = data;
              else bytes = Buffer.from(data);
              dispatcher.receive(bytes.toString("utf8"));
            } catch {
              socket.close(1002, "Invalid tunnel frame");
            }
          });
          socket.on("unexpected-response", (_request, response) => {
            response.resume();
            if (response.statusCode === 403) client.fence();
            fail(response.statusCode === 401 ? "TUNNEL_UNAUTHENTICATED" : "TUNNEL_DISCONNECTED");
          });
          socket.on("error", () => fail());
          socket.on("close", () => fail());
          return Effect.sync(() => {
            clearTimeout(expires);
            dispatcher.close();
            socket.terminate();
          });
        }),
      ),
    );
  }).pipe(
    Effect.catch((error) =>
      error.code === "TUNNEL_UNAUTHENTICATED"
        ? client.refresh.pipe(Effect.andThen(Effect.fail(error)))
        : Effect.fail(error),
    ),
    Effect.retry(
      Schedule.min([Schedule.exponential("1 second"), Schedule.spaced("30 seconds")]).pipe(
        Schedule.jittered,
        Schedule.while(() => client.active()),
      ),
    ),
  );
