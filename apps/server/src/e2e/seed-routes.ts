import { respond, v } from "../shared/http";
import {
  seedActorInput,
  seedMessagesInput,
  seedWorkspaceInput,
  signE2eSessionCookie,
  type E2eSeedService,
} from "./seed-service";
import { Hono } from "hono";
import { z } from "zod";

const cookieHeader = z.object({ cookie: z.string().optional() });

/**
 * Test-only fast seeding routes for the dedicated `_e2e_test` database.
 */
export function createE2eSeedRoutes(service: E2eSeedService) {
  return new Hono()
    .post("/seed/actor", v("json", seedActorInput), async (c) => {
      const { sessionToken, ...result } = await service.seedActor(c.req.valid("json"));
      if (sessionToken) c.header("Set-Cookie", signE2eSessionCookie(sessionToken));
      return respond(c, result);
    })
    .post(
      "/seed/workspace",
      v("header", cookieHeader),
      v("json", seedWorkspaceInput),
      async (c) => {
        const { sessionToken, ...result } = await service.seedWorkspace(
          c.req.valid("header").cookie,
          c.req.valid("json"),
        );
        if (sessionToken) c.header("Set-Cookie", signE2eSessionCookie(sessionToken));
        return respond(c, result);
      },
    )
    .post("/seed/messages", v("header", cookieHeader), v("json", seedMessagesInput), async (c) => {
      return respond(
        c,
        await service.seedMessages(c.req.valid("header").cookie, c.req.valid("json")),
      );
    });
}
