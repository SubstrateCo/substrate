import { deviceHttpV1, type DeviceDescriptor } from "@substrate/contracts/device-api";

import type { DeviceEvents } from "./events.ts";
import type { ClientSessions, ClientSession } from "./sessions.ts";
import { redeemInput } from "./sessions.ts";
import { Hono } from "hono";
import { z } from "zod";

export type DeviceOperation = keyof typeof deviceHttpV1;
export type DeviceHandlers = {
  [K in DeviceOperation]: (
    input: z.output<(typeof deviceHttpV1)[K]["input"]>,
    session: ClientSession,
  ) => Promise<z.input<(typeof deviceHttpV1)[K]["output"]>>;
};
export function createDeviceApi(options: {
  descriptor(): DeviceDescriptor;
  sessions: ClientSessions;
  events: DeviceEvents;
  hosts: readonly string[];
  origins: readonly string[];
  handlers: DeviceHandlers;
  stopLocal?(token: string): boolean;
  detachLocal?(token: string): Promise<boolean>;
}) {
  const app = new Hono<{ Variables: { session: ClientSession } }>();
  app.use("*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    const host = c.req.header("host") ?? new URL(c.req.url).host;
    const origin = c.req.header("origin");
    if (
      !options.hosts.includes(host) ||
      (origin !== undefined && !options.origins.includes(origin))
    )
      return c.json({ error: "FORBIDDEN" }, 403);
    if (origin) {
      c.header("Access-Control-Allow-Origin", origin);
      c.header("Vary", "Origin");
    }
    if (c.req.method === "OPTIONS") {
      c.header("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      c.header("Access-Control-Allow-Headers", "Authorization, Content-Type");
      if (origin && c.req.header("access-control-request-private-network") === "true")
        c.header("Access-Control-Allow-Private-Network", "true");
      return c.body(null, 204);
    }
    await next();
  });
  app.get("/v1/descriptor", (c) => c.json(options.descriptor()));
  app.post("/v1/local/shutdown", async (c) => {
    const input = z
      .strictObject({ token: z.string().min(32).max(200) })
      .safeParse(await c.req.json().catch(() => null));
    if (!input.success || !options.stopLocal?.(input.data.token))
      return c.json({ error: "UNAUTHENTICATED" }, 401);
    return c.json({ stopped: true });
  });
  app.post("/v1/local/detach", async (c) => {
    const input = z
      .strictObject({ token: z.string().min(32).max(200) })
      .safeParse(await c.req.json().catch(() => null));
    if (!input.success || !(await options.detachLocal?.(input.data.token)))
      return c.json({ error: "UNAUTHENTICATED" }, 401);
    return c.json({ detached: true });
  });
  app.post("/v1/auth/redeem", async (c) => {
    try {
      return c.json(await options.sessions.redeem(redeemInput.parse(await c.req.json())));
    } catch {
      return c.json({ error: "UNAUTHENTICATED" }, 401);
    }
  });
  app.use("/v1/*", async (c, next) => {
    const session = options.sessions.authenticate(c.req.header("authorization"));
    if (!session) return c.json({ error: "UNAUTHENTICATED" }, 401);
    c.set("session", session);
    await next();
  });
  app.get(
    "/v1/events",
    (c) =>
      new Response(options.events.stream(c.var.session, c.req.raw.signal), {
        headers: {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-store",
          "X-Accel-Buffering": "no",
        },
      }),
  );
  // SAFETY: this closed contract object contains exactly DeviceOperation keys.
  for (const operation of Object.keys(deviceHttpV1) as DeviceOperation[]) {
    app.post(`/v1/${operation}`, async (c) => {
      const contract = deviceHttpV1[operation];
      const input = contract.input.safeParse(await c.req.json().catch(() => null));
      if (!input.success) return c.json({ error: "INVALID_INPUT" }, 400);
      const session = c.var.session;
      if (!session.organizationIds.includes(input.data.organizationId))
        return c.json({ error: "FORBIDDEN" }, 403);
      try {
        // SAFETY: operation selects matching input/output schemas and the corresponding handler.
        const handler = options.handlers[operation] as (
          value: typeof input.data,
          session: ClientSession,
        ) => Promise<z.input<(typeof deviceHttpV1)[DeviceOperation]["output"]>>;
        const data = await handler(input.data, session);
        if (session.abort.signal.aborted) return c.json({ error: "UNAUTHENTICATED" }, 401);
        return c.json(contract.output.parse(data));
      } catch {
        return c.json({ error: "OPERATION_FAILED" }, 400);
      }
    });
  }
  return app;
}
