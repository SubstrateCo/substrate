/**
 * The MCP endpoint of one external assistant. Each assistant has its own URL, so a platform that
 * keys a connector by its URL can hold several assistants, and the URL can name the assistant as
 * an OAuth resource.
 */
export function externalMcpPath(assistantId: string) {
  return `/mcp/a/${encodeURIComponent(assistantId)}`;
}

/** The assistant's MCP URL on the server's public base URL, which may have a path. */
export function externalMcpUrl(baseUrl: string, assistantId: string) {
  return `${baseUrl.replace(/\/+$/, "")}${externalMcpPath(assistantId)}`;
}

const assistantIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * The assistant an OAuth resource names, when the resource is exactly an assistant's MCP URL on
 * this base URL. Anything else, such as another host or a trailing slash, names none.
 */
export function externalMcpAssistantId(baseUrl: string, resource: string): string | undefined {
  const prefix = externalMcpUrl(baseUrl, "");
  if (!resource.startsWith(prefix)) return undefined;
  const id = resource.slice(prefix.length);
  return assistantIdPattern.test(id) ? id : undefined;
}

/** Where the assistant's protected-resource metadata is (RFC 9728 path insertion). */
export function externalMcpResourceMetadataUrl(baseUrl: string, assistantId: string) {
  const url = new URL(externalMcpUrl(baseUrl, assistantId));
  return `${url.origin}/.well-known/oauth-protected-resource${url.pathname}`;
}
