import { externalMcpUrl } from "@substrate/contracts/external-assistants";

import { environment } from "../environment";
import { mcpScope } from "./external-access";
import type { Auth } from "./server";
import type { Context } from "hono";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { z } from "zod";

/** Where Better Auth is mounted. With `baseURL` = the API origin, the OAuth issuer is this URL. */
export const authBasePath = "/api/auth";
const assistantId = z.uuid();
const publicDocuments = cors({ origin: "*", allowMethods: ["GET", "HEAD", "OPTIONS"] });

/**
 * Discovery documents at the root `/.well-known` locations that clients derive from the issuer
 * `<api>/api/auth` (RFC 8414 path insertion, and the same for OpenID configuration), and the
 * protected-resource document (RFC 9728) of each assistant's MCP URL. All are public.
 */
export function createDiscoveryRoutes(auth: Pick<Auth, "handler">) {
  const issuerDocument = (name: string) => (c: Context) =>
    auth.handler(
      new Request(new URL(`${authBasePath}/.well-known/${name}`, c.req.url), {
        method: c.req.method,
      }),
    );
  return (
    new Hono()
      .use(publicDocuments)
      .get(
        `/oauth-authorization-server${authBasePath}`,
        issuerDocument("oauth-authorization-server"),
      )
      .get(`/openid-configuration${authBasePath}`, issuerDocument("openid-configuration"))
      // The same document for every well-formed ID, so it does not tell whether an assistant exists.
      .get("/oauth-protected-resource/mcp/a/:assistantId", (c) => {
        const id = assistantId.safeParse(c.req.param("assistantId"));
        if (!id.success) return c.body(null, 404);
        c.header("Cache-Control", "public, max-age=60");
        return c.json({
          resource: externalMcpUrl(environment.apiURL, id.data),
          authorization_servers: [`${environment.apiURL}${authBasePath}`],
          scopes_supported: [mcpScope, "offline_access"],
          bearer_methods_supported: ["header"],
        });
      })
  );
}

/** The issuer's own `/.well-known` documents under `/api/auth`, public like the root ones. */
export function createIssuerDiscoveryRoutes(auth: Pick<Auth, "handler">) {
  return new Hono()
    .use(publicDocuments)
    .get("/oauth-authorization-server", (c) => auth.handler(c.req.raw))
    .get("/openid-configuration", (c) => auth.handler(c.req.raw));
}
