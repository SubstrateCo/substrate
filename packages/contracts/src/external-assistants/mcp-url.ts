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
