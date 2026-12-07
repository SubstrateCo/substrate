import type { ExternalAssistantIdentity } from "@substrate/database/external-assistants";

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

/**
 * The challenge for a missing or refused credential, built only here. On a per-assistant path the
 * OAuth step adds that assistant's `resource_metadata`; the legacy path stays key-only.
 */
function bearerChallenge(_pathAssistantId: string | undefined) {
  return "Bearer";
}

/**
 * One answer for every refused credential: no key, a malformed, unknown or revoked key, an
 * assistant that is off or removed, and a key of another assistant. A caller learns nothing about
 * which assistants exist.
 */
function unauthorized(c: Context<Env>) {
  c.header("WWW-Authenticate", bearerChallenge(c.var.pathAssistantId));
  return rpcError(
    c,
    401,
    "Send your Substrate API key as Authorization: Bearer <key>. If the key was replaced or the assistant was turned off, ask your owner for a new key.",
  );
}

/**
 * The remote MCP endpoint of external assistants, mounted at /mcp outside /api: it takes no
 * session cookie, only an assistant's API key. Stateless Streamable HTTP with JSON responses, so
 * only POST.
 * - `/mcp/a/:assistantId`: the assistant's own URL (`externalMcpUrl`). The key must belong to it.
 * - `/mcp`: the legacy key-only path, where the key alone names the assistant. It stays for
 *   assistants connected before per-assistant URLs and never starts OAuth.
 */
export function createExternalMcpRoutes(service: ExternalMcpService) {
  async function authenticate(c: Context<Env>, next: Next) {
    // Assistants call from their provider's servers. A browser request is refused, so a page
    // cannot use a key that leaked into it, and DNS rebinding gains nothing.
    if (c.req.header("Origin") !== undefined)
      return rpcError(c, 403, "Browser requests are not accepted.");
    const key = /^Bearer\s+(\S+)$/i.exec(c.req.header("Authorization") ?? "")?.[1];
    const assistant = key ? await service.authenticate(key) : null;
    const pathId = c.var.pathAssistantId;
    if (!assistant || (pathId !== undefined && assistant.assistantId !== pathId))
      return unauthorized(c);
    c.set("assistant", assistant);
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
    const response = await handleMcpRequest(service, c.var.assistant, c.req.raw, body.data);
    return response ?? unauthorized(c);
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
