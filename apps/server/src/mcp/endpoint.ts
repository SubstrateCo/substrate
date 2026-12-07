import type { ExternalAssistantIdentity } from "@substrate/database/external-assistants";

import { handleMcpRequest, rpcBody } from "./server";
import type { ExternalMcpService } from "./service";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { ContentfulStatusCode } from "hono/utils/http-status";

const maxBodyBytes = 1024 * 1024;

/** A JSON-RPC error without a request ID, as the MCP transport answers HTTP-level failures. */
function rpcError(c: Context, status: ContentfulStatusCode, message: string) {
  return c.json({ jsonrpc: "2.0", error: { code: -32000, message }, id: null }, status);
}

function unauthorized(c: Context) {
  c.header("WWW-Authenticate", "Bearer");
  return rpcError(
    c,
    401,
    "Send your Substrate API key as Authorization: Bearer <key>. If the key was replaced or the assistant was turned off, ask your owner for a new key.",
  );
}

/**
 * The remote MCP endpoint of external assistants, mounted outside /api: it takes no session
 * cookie, only an assistant's API key. Stateless Streamable HTTP with JSON responses, so only POST.
 */
export function createExternalMcpRoutes(service: ExternalMcpService) {
  return new Hono<{ Variables: { assistant: ExternalAssistantIdentity } }>()
    .use("*", async (c, next) => {
      await next();
      c.header("Cache-Control", "no-store");
    })
    .on(["GET", "DELETE"], "/", (c) => {
      c.header("Allow", "POST");
      return rpcError(c, 405, "This MCP server is stateless. Send each request with POST.");
    })
    .post(
      "/",
      async (c, next) => {
        // Assistants call from their provider's servers. A browser request is refused, so a page
        // cannot use a key that leaked into it, and DNS rebinding gains nothing.
        if (c.req.header("Origin") !== undefined)
          return rpcError(c, 403, "Browser requests are not accepted.");
        const key = /^Bearer\s+(\S+)$/i.exec(c.req.header("Authorization") ?? "")?.[1];
        const assistant = key ? await service.authenticate(key) : null;
        if (!assistant) return unauthorized(c);
        c.set("assistant", assistant);
        await next();
      },
      bodyLimit({
        maxSize: maxBodyBytes,
        onError: (c) =>
          rpcError(c, 413, "The request body is larger than 1 MiB. Send a smaller request."),
      }),
      async (c) => {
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
              error: {
                code: -32600,
                message: "Invalid Request: send a JSON-RPC message or a batch.",
              },
              id: null,
            },
            400,
          );
        const response = await handleMcpRequest(service, c.var.assistant, c.req.raw, body.data);
        return response ?? unauthorized(c);
      },
    );
}
