import { apiProtocol, apiProtocolHeader } from "@substrate/contracts/compatibility";
import { realtimeMessage, type RealtimeUpdate } from "@substrate/contracts/realtime";

import { DeviceError } from "../errors.ts";
import type { PlatformClient } from "./client.ts";
import { Effect, Schedule } from "effect";
import WebSocket from "ws";

/** This connection belongs to the device Scope, independently of HTTP/SSE clients. */
export const deviceRealtime = (client: PlatformClient, receive: (event: RealtimeUpdate) => void) =>
  Effect.callback<void, DeviceError>((resume) => {
    const state = client.state();
    const url = new URL("/api/v1/realtime", state.platformOrigin);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    url.searchParams.set("apiProtocol", String(apiProtocol));
    const socket = new WebSocket(url, {
      headers: {
        [apiProtocolHeader]: String(apiProtocol),
        authorization: `Bearer ${state.credentials.deviceAccessToken}`,
        "X-Substrate-Runtime-Epoch": String(state.credentials.runtimeEpoch),
      },
      handshakeTimeout: 15_000,
      maxPayload: 1024 * 1024,
    });
    const down = () => receive({ type: "status", status: "disconnected" });
    socket.on("message", (data) => {
      try {
        let text: string;
        if (Buffer.isBuffer(data)) text = data.toString("utf8");
        else if (Array.isArray(data)) text = Buffer.concat(data).toString("utf8");
        else text = new TextDecoder().decode(data);
        const message = realtimeMessage.parse(JSON.parse(text));
        if (message.type === "ready" || message.type === "change") receive(message);
      } catch {
        socket.close(1002, "Invalid realtime message");
      }
    });
    socket.on("unexpected-response", (_request, response) => {
      response.resume();
      if (response.statusCode === 403) client.fence();
      resume(
        Effect.fail(
          new DeviceError({
            code:
              response.statusCode === 401 ? "REALTIME_UNAUTHENTICATED" : "REALTIME_DISCONNECTED",
            message: "Device realtime handshake failed.",
          }),
        ),
      );
    });
    socket.on("error", () => {
      down();
      resume(
        Effect.fail(
          new DeviceError({
            code: "REALTIME_DISCONNECTED",
            message: "Device realtime disconnected.",
          }),
        ),
      );
    });
    socket.on("close", () => {
      down();
      resume(
        Effect.fail(
          new DeviceError({
            code: "REALTIME_DISCONNECTED",
            message: "Device realtime disconnected.",
          }),
        ),
      );
    });
    return Effect.sync(() => {
      down();
      socket.terminate();
    });
  }).pipe(
    Effect.catch((error) =>
      error.code === "REALTIME_UNAUTHENTICATED"
        ? client.refresh.pipe(Effect.andThen(Effect.fail(error)))
        : Effect.fail(error),
    ),
    Effect.retry(
      Schedule.min([Schedule.exponential("1 second"), Schedule.spaced("30 seconds")]).pipe(
        Schedule.jittered,
      ),
    ),
  );
