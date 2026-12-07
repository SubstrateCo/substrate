import { readSignal, signalEtag, type SignalRead } from "@substrate/database/external-assistants";
import type { Database } from "@substrate/database/trusted";

import { Hono } from "hono";

export type SignalReader = (token: string, ifNoneMatch: string | undefined) => Promise<SignalRead>;

/** Reads signals on the read-only pool when there is one: the check never writes. */
export function createSignalReader({
  db,
  readOnlyDb,
}: {
  db: Database;
  readOnlyDb?: Database;
}): SignalReader {
  return (token, ifNoneMatch) => readSignal(readOnlyDb ?? db, token, ifNoneMatch);
}

/**
 * Signal URLs of external assistants: `GET /agent-signals/:token`. Mounted outside /api: it takes
 * no cookie and no credential, and tells only whether new work waits. The token is never logged.
 */
export function createSignalRoutes(read: SignalReader) {
  return new Hono()
    .use("*", async (c, next) => {
      await next();
      c.header("Cache-Control", "no-store");
    })
    .get("/:token", async (c) => {
      const signal = await read(c.req.param("token"), c.req.header("If-None-Match"));
      switch (signal.status) {
        case 200:
          c.header("ETag", signalEtag(signal.value));
          return c.json({ v: signal.value }, 200);
        case 304:
          c.header("ETag", signalEtag(signal.value));
          return c.body(null, 304);
        case 410:
          return c.json({ error: signal.reason, next_step: signal.nextStep }, 410);
        case 404:
          return c.json({ error: "not_found" }, 404);
      }
    });
}
