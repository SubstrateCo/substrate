import {
  assignManagedConnection,
  createManagedConnection,
  managedConnectionParams,
  rotateManagedConnection,
  updateManagedConnectionTools,
} from "@substrate/contracts/mcp-connections";
import { googleConsent } from "@substrate/contracts/mcp-connections/google";
import { workspaceInput } from "@substrate/contracts/workspace";

import {
  mcpBrowserCallbackPath,
  mcpBrowserCookie,
  mcpBrowserFlowTTL,
} from "../../integrations/mcp/browser-handoff";
import { htmlPage, setHtmlPageHeaders } from "../../shared/html-page";
import { respond, v } from "../../shared/http";
import type { ScopeEnv, Scopes } from "../../shared/scope/scope";
import type { ManagedConnectionService } from "./service";
import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { z } from "zod";

const callbackInput = z.object({
  state: z.string().min(1).max(8192),
  code: z.string().max(8192).optional(),
  error: z.string().max(500).optional(),
  iss: z.string().max(2048).optional(),
});

export function createManagedConnectionRoutes(
  service: ManagedConnectionService,
  scopes: Pick<Scopes, "workspace" | "authenticated">,
) {
  return new Hono<ScopeEnv>()
    .get(
      "/oauth/browser-start",
      v("query", z.object({ ticket: z.string().max(128) })),
      async (c) => {
        setHtmlPageHeaders(c);
        const started = await service.browserStart(c.req.valid("query").ticket);
        if (!started)
          return c.html(
            htmlPage({
              title: "Sign-in could not start",
              paragraphs: ["Return to Substrate and try again."],
              actions: [],
            }),
            400,
          );
        setCookie(c, mcpBrowserCookie(started.state), started.browser, {
          path: mcpBrowserCallbackPath,
          httpOnly: true,
          secure: started.secure,
          sameSite: "Lax",
          maxAge: mcpBrowserFlowTTL / 1000,
        });
        return c.redirect(started.url);
      },
    )
    .get("/oauth/browser-callback", v("query", callbackInput), async (c) => {
      setHtmlPageHeaders(c);
      const { iss, ...input } = c.req.valid("query");
      const name = mcpBrowserCookie(input.state);
      const browser = getCookie(c, name);
      deleteCookie(c, name, { path: mcpBrowserCallbackPath });
      const success = await service.browserCallback({ ...input, issuer: iss }, browser);
      return c.html(
        htmlPage({
          title: success ? "Connection signed in" : "Sign-in failed or expired",
          paragraphs: [
            success
              ? "You can close this tab and return to Substrate."
              : "Return to Substrate and try again.",
          ],
          actions: [],
        }),
        success ? 200 : 400,
      );
    })
    .get("/", v("query", workspaceInput.partial()), scopes.workspace("query"), async (c) =>
      respond(c, await service.list(c.var.scope)),
    )
    .post(
      "/",
      scopes.authenticated(),
      v("json", createManagedConnection),
      v("query", workspaceInput.partial()),
      scopes.workspace("query"),
      async (c) => respond(c, await service.create(c.var.scope, c.req.valid("json"))),
    )
    .get("/oauth/callback", v("query", callbackInput), scopes.workspace(), async (c) => {
      const { iss, ...input } = c.req.valid("query");
      return respond(c, await service.callback(c.var.scope, { ...input, issuer: iss }));
    })
    .post(
      "/:connectionId/remove",
      v("param", managedConnectionParams),
      scopes.workspace(),
      async (c) => respond(c, await service.remove(c.var.scope, c.req.valid("param").connectionId)),
    )
    .post(
      "/:connectionId/assign",
      v("param", managedConnectionParams),
      v("json", assignManagedConnection),
      scopes.workspace(),
      async (c) =>
        respond(
          c,
          await service.assign(c.var.scope, c.req.valid("param").connectionId, c.req.valid("json")),
        ),
    )
    .post(
      "/:connectionId/rotate",
      v("param", managedConnectionParams),
      v("json", rotateManagedConnection),
      scopes.workspace(),
      async (c) =>
        respond(
          c,
          await service.rotate(
            c.var.scope,
            c.req.valid("param").connectionId,
            c.req.valid("json").secret,
          ),
        ),
    )
    .post(
      "/:connectionId/disconnect",
      v("param", managedConnectionParams),
      scopes.workspace(),
      async (c) =>
        respond(c, await service.disconnect(c.var.scope, c.req.valid("param").connectionId)),
    )
    .post(
      "/:connectionId/google",
      v("param", managedConnectionParams),
      scopes.workspace(),
      v("json", googleConsent),
      async (c) =>
        respond(
          c,
          await service.connect(
            c.var.scope,
            c.req.valid("param").connectionId,
            c.req.valid("json"),
          ),
        ),
    )
    .post(
      "/:connectionId/connect",
      v("param", managedConnectionParams),
      scopes.workspace(),
      async (c) =>
        respond(c, await service.connect(c.var.scope, c.req.valid("param").connectionId)),
    )
    .post(
      "/:connectionId/tools",
      v("param", managedConnectionParams),
      v("json", updateManagedConnectionTools),
      scopes.workspace(),
      async (c) =>
        respond(
          c,
          await service.updateTools(
            c.var.scope,
            c.req.valid("param").connectionId,
            c.req.valid("json"),
          ),
        ),
    )
    .post(
      "/:connectionId/probe",
      v("param", managedConnectionParams),
      scopes.workspace(),
      async (c) => respond(c, await service.probe(c.var.scope, c.req.valid("param").connectionId)),
    );
}
