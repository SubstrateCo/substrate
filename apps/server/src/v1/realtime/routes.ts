import { compatibilityFailure, isSupportedApiProtocol } from "@substrate/contracts/compatibility";
import { tunnelLimits } from "@substrate/contracts/device-api";
import { realtimeClientMessage, realtimeConnectInput } from "@substrate/contracts/realtime";

import { isTrustedOrigin } from "../../shared/origin/check";
import type { RealtimeHub } from "./hub";
import { upgradeWebSocket, websocket, type BunWebSocketData } from "@hono/bun";
import { zValidator } from "@hono/zod-validator";
import type { ServerWebSocket } from "bun";
import { Hono } from "hono";
import { z } from "zod";

export function createRealtimeRoutes(hub: RealtimeHub, trustedOrigins: string[]) {
  type Connection = NonNullable<Awaited<ReturnType<RealtimeHub["reserve"]>>>;
  const peers = new WeakMap<object, Connection>();
  const app = new Hono<{ Variables: { connection: Connection } }>().get(
    "/realtime",
    async (c, next) => {
      const origin = c.req.header("origin");
      const deviceBearer = /^Bearer sda_[A-Za-z0-9_-]{43}$/.test(
        c.req.header("authorization") ?? "",
      );
      if (!deviceBearer && !isTrustedOrigin(origin, trustedOrigins)) return c.body(null, 403);
      if (c.req.header("upgrade")?.toLowerCase() !== "websocket") return c.body(null, 426);
      const protocols = c.req.queries("apiProtocol");
      if (protocols?.length !== 1 || !isSupportedApiProtocol(protocols[0])) {
        c.header("Cache-Control", "no-store");
        return c.json(compatibilityFailure(), 409);
      }
      await next();
    },
    zValidator(
      "query",
      z
        .object({
          apiProtocol: z.string().refine(isSupportedApiProtocol),
          organizationId: realtimeConnectInput.shape.organizationId.unwrap().optional(),
          presence: z.literal("1").optional(),
          // An unknown cursor only means a full resync, so it never rejects the connection.
          resume: z.string().max(200).optional(),
        })
        .strict(),
      (result, c) => {
        if (!result.success) return c.body(null, 400);
      },
    ),
    async (c, next) => {
      let connection: Connection | null = null;
      try {
        const query = c.req.valid("query");
        connection = await hub.reserve(
          c.req.raw.headers,
          query.organizationId ?? null,
          query.presence === "1",
          query.resume,
        );
        if (!connection) return c.body(null, 403);
        c.set("connection", connection);
        await next();
      } catch {
        if (connection) hub.close(connection);
        return c.body(null, 503);
      }
    },
    upgradeWebSocket((c) => {
      const connection = c.get("connection");
      return {
        onOpen(_event, ws) {
          // The adapter types its socket as any; under Bun it is Bun's server socket.
          const raw: ServerWebSocket<BunWebSocketData> | undefined = ws.raw;
          if (!raw) {
            hub.close(connection);
            return;
          }
          peers.set(raw, connection);
          void hub.open(connection, {
            send: (data) => raw.send(data),
            close: (code, reason) => raw.close(code, reason),
            terminate: () => raw.terminate(),
            ping: () => {
              raw.ping();
            },
            bufferedAmount: () => raw.getBufferedAmount(),
          });
        },
        onMessage(event) {
          try {
            const text = z.string().max(8192).safeParse(event.data);
            if (!text.success) {
              hub.unexpectedMessage(connection);
              return;
            }
            const message = realtimeClientMessage.safeParse(JSON.parse(text.data));
            if (!message.success) {
              hub.unexpectedMessage(connection);
              return;
            }
            hub.message(connection, message.data);
          } catch {
            hub.unexpectedMessage(connection);
          }
        },
        onClose(event) {
          hub.close(connection, event.code !== 1000 && event.code !== 1005 && event.code !== 1008);
        },
        onError() {
          hub.close(connection, true);
        },
      };
    }),
  );
  return {
    app,
    websocket: {
      ...websocket,
      maxPayloadLength: tunnelLimits.frameBytes,
      backpressureLimit: tunnelLimits.frameBytes * 2,
      closeOnBackpressureLimit: true,
      idleTimeout: 45,
      pong(ws: Parameters<typeof websocket.open>[0]) {
        const connection = peers.get(ws);
        if (connection) hub.pong(connection);
      },
    },
  };
}
