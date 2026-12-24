import "./integration-purge";
import * as egress from "../src/integrations/mcp/egress";
import { mock } from "bun:test";

// The SDK still performs initialization, discovery and calls. Only the network hop
// to a Playwright worker's recording provider is replaced in the integration API.
if (process.env.NODE_ENV !== "test") throw new Error("Integration servers only");
await mock.module("../src/integrations/mcp/egress", () => ({
  ...egress,
  safeFetch(endpoint: string, init: RequestInit) {
    const url = egress.validateEndpoint(endpoint);
    if (
      process.env.E2E_MCP_PORT &&
      ["https://mcp.example.test/mcp", "https://api.githubcopilot.com/mcp/"].includes(url.href)
    ) {
      return fetch(`http://127.0.0.1:${Number(process.env.E2E_MCP_PORT)}/mcp`, {
        ...init,
        redirect: "error",
      });
    }
    if (url.hostname !== "managed-mcp.invalid" || Number(url.port) < 1024)
      throw new egress.ManagedMcpTransportError("destination");
    return fetch(`http://127.0.0.1:${url.port}${url.pathname}${url.search}`, {
      ...init,
      redirect: "error",
    });
  },
}));
