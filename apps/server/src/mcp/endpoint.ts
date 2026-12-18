import { externalKeyPrefix } from "@substrate/contracts/external-assistants";
import type { ExternalAssistantIdentity } from "@substrate/database/external-assistants";

import { mcpScope } from "../auth/external-access";
import { admit } from "../shared/rate-limit/admission";
import { ratePolicies } from "../shared/rate-limit/policies";
import type { RateLimiter } from "../shared/rate-limit/types";
import { handleMcpRequest, rpcBody } from "./server";
import type { ExternalMcpService } from "./service";
import { Hono, type Context, type Next } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { z } from "zod";

const maxBodyBytes = 1024 * 1024;
const assistantIdParam = z.uuid();

type Env = {
  Variables: {
    assistant: ExternalAssistantIdentity;
    /** The assistant the path names; undefined on the legacy `/mcp` path. */
    pathAssistantId: string | undefined;
  };
};

/** A JSON-RPC error without a request ID, as the MCP transport answers HTTP-level failures. */
function rpcError(c: Context, status: ContentfulStatusCode, message: string) {
  return c.json({ jsonrpc: "2.0", error: { code: -32000, message }, id: null }, status);
}

/** Why a request is refused: no credential, a refused one, or a valid token without `mcp`. */
type Refusal = "missing" | "invalid_token" | "insufficient_scope";

/**
 * The challenge for a refused request, built only here (RFC 6750, RFC 9728). On an assistant's own
 * URL it names where the assistant's protected-resource metadata is, so an OAuth client can find
 * how to sign in; the legacy `/mcp` path is key-only and names none.
 */
function bearerChallenge(resourceMetadataUrl: string | undefined, refusal: Refusal) {
  const parameters = [
    resourceMetadataUrl && `resource_metadata="${resourceMetadataUrl}"`,
    refusal === "missing" ? undefined : `error="${refusal}"`,
    refusal === "insufficient_scope" ? `scope="${mcpScope}"` : undefined,
  ].filter(Boolean);
  return parameters.length ? `Bearer ${parameters.join(", ")}` : "Bearer";
}

/**
 * One answer for every refused credential: none, a malformed, unknown, replaced or expired key or
 * token, one issued before a disconnect, an assistant that is off or removed, and a credential of
 * another assistant. A caller learns nothing about which assistants exist. Only a valid token
 * without the `mcp` scope gets its own answer, 403, so the client can ask for the scope.
 */
function refuse(c: Context<Env>, service: ExternalMcpService, refusal: Refusal) {
  const pathId = c.var.pathAssistantId;
  const metadata = pathId === undefined ? undefined : service.resourceMetadataUrl(pathId);
  c.header("WWW-Authenticate", bearerChallenge(metadata, refusal));
  if (refusal === "insufficient_scope")
    return rpcError(c, 403, "This token lacks the mcp scope. Connect again to allow it.");
  return rpcError(
    c,
    401,
    "Send your Substrate credential as Authorization: Bearer <credential>. If it was replaced, or the assistant was turned off or disconnected, ask your owner to connect it again.",
  );
}

/**
 * The remote MCP endpoint of external assistants, mounted at /mcp outside /api: it takes no
 * session cookie, only an assistant's API key or OAuth access token. Stateless Streamable HTTP
 * with JSON responses, so only POST.
 * - `/mcp/a/:assistantId`: the assistant's own URL (`externalMcpUrl`), also its OAuth resource.
 *   The key must belong to it; an access token must name this URL as its audience.
 * - `/mcp`: the legacy key-only path, where the key alone names the assistant. It stays for
 *   assistants connected before per-assistant URLs and never starts OAuth.
 */
export function createExternalMcpRoutes(service: ExternalMcpService, rateLimiter: RateLimiter) {
  async function authenticate(c: Context<Env>, next: Next) {
    // Assistants call from their provider's servers. A browser request is refused, so a page
    // cannot use a key that leaked into it, and DNS rebinding gains nothing.
    if (c.req.header("Origin") !== undefined)
      return rpcError(c, 403, "Browser requests are not accepted.");
    const credential = /^Bearer\s+(\S+)$/i.exec(c.req.header("Authorization") ?? "")?.[1];
    if (!credential) return refuse(c, service, "missing");
    const pathId = c.var.pathAssistantId;
    // A key on either path; an OAuth access token only on the assistant's own URL, its audience.
    if (pathId === undefined || credential.startsWith(externalKeyPrefix)) {
      // On the assistant's own URL, a key of another assistant matches nothing.
      const assistant = await service.authenticate(credential, pathId);
      if (!assistant) return refuse(c, service, "invalid_token");
      c.set("assistant", assistant);
    } else {
      const result = await service.authenticateToken(credential, pathId);
      if (result.refused) return refuse(c, service, result.refused);
      c.set("assistant", result.assistant);
    }
    await next();
  }
  const limit = bodyLimit({
    maxSize: maxBodyBytes,
    onError: (c) =>
      rpcError(c, 413, "The request body is larger than 1 MiB. Send a smaller request."),
  });
  async function answer(c: Context<Env>) {
    let body;
    try {
      body = rpcBody.safeParse(await c.req.json());
    } catch {
      return c.json(
        {
          jsonrpc: "2.0",
          error: { code: -32700, message: "Parse error: the body is not JSON." },
          id: null,
        },
        400,
      );
    }
    if (!body.success)
      return c.json(
        {
          jsonrpc: "2.0",
          error: { code: -32600, message: "Invalid Request: send a JSON-RPC message or a batch." },
          id: null,
        },
        400,
      );
    await admit(
      rateLimiter,
      ratePolicies.toolCalls,
      [c.var.assistant.userId],
      Array.isArray(body.data) ? body.data.length : 1,
    );
    const response = await handleMcpRequest(service, c.var.assistant, c.req.raw, body.data);
    return response ?? refuse(c, service, "invalid_token");
  }
  return new Hono<Env>()
    .use("*", async (c, next) => {
      await next();
      c.header("Cache-Control", "no-store");
    })
    .on(["GET", "DELETE"], ["/", "/a/:assistantId"], (c) => {
      c.header("Allow", "POST");
      return rpcError(c, 405, "This MCP server is stateless. Send each request with POST.");
    })
    .post(
      "/",
      async (c, next) => {
        c.set("pathAssistantId", undefined);
        await next();
      },
      authenticate,
      limit,
      answer,
    )
    .post(
      "/a/:assistantId",
      async (c, next) => {
        // Checked before any query: a path that cannot name an assistant is not an endpoint.
        const id = assistantIdParam.safeParse(c.req.param("assistantId"));
        if (!id.success) return rpcError(c, 404, "No MCP server at this URL.");
        c.set("pathAssistantId", id.data);
        await next();
      },
      authenticate,
      limit,
      answer,
    );
}
