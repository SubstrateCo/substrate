import type { HookEndpointContext } from "better-auth";
import { APIError } from "better-auth/api";
import { z } from "zod";

/** The OAuth scope that lets an external assistant call its MCP endpoint. */
export const mcpScope = "mcp";
export const oauthScopes = ["openid", "offline_access", mcpScope];

/**
 * Per-key limit of the API-key plugin. Its window restarts only after a pause longer than the
 * window, so a client that keeps calling less than a second apart is refused after 100 calls and
 * may call again after one quiet second. Refusals are 429 `RATE_LIMITED` with `tryAgainIn` in ms.
 */
export const apiKeyRateLimit = { enabled: true, timeWindow: 1000, maxRequests: 100 };

/**
 * Better Auth endpoints that no HTTP client may call. Server code still calls them through
 * `auth.api`, which does not apply this list.
 */
export const disabledAuthPaths = [
  // The JWT plugin signs OAuth tokens only; a session must not become a bearer JWT.
  "/token",
  // The external assistant service manages keys after checking their owner and assistant.
  "/api-key/create",
  "/api-key/get",
  "/api-key/list",
  "/api-key/update",
  "/api-key/delete",
  "/api-key/verify",
  "/api-key/delete-all-expired-api-keys",
  // OAuth clients come only from Client ID Metadata Documents. Without this list, any signed-in
  // user could register or manage clients.
  "/oauth2/register",
  "/oauth2/create-client",
  "/oauth2/get-client",
  "/oauth2/get-clients",
  "/oauth2/update-client",
  "/oauth2/delete-client",
  "/oauth2/client/rotate-secret",
];

const resourceParameter = z
  .object({ resource: z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]) })
  .loose();

/**
 * Every authorization request must name a registered resource (RFC 8707), so each token's `aud`
 * names one assistant. Without `resource` the provider would issue a token without an audience.
 * The provider itself refuses a resource that is not registered or not linked to the client.
 */
export function requireOAuthResource({
  path,
  query,
  body,
}: Pick<HookEndpointContext, "path" | "query" | "body">) {
  if (path !== "/oauth2/authorize") return;
  if (
    resourceParameter.safeParse(query ?? {}).success ||
    resourceParameter.safeParse(body ?? {}).success
  )
    return;
  throw new APIError("BAD_REQUEST", {
    error: "invalid_target",
    error_description: "Name the assistant's MCP URL in the resource parameter.",
  });
}
