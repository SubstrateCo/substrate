import {
  externalMcpAssistantId,
  externalMcpPath,
  externalMcpResourceMetadataUrl,
  externalMcpUrl,
} from "./mcp-url.ts";
import { expect, test } from "bun:test";

const id = "0195f0a4-6b8e-7c3d-9a1b-2c3d4e5f6a7b";

test("the MCP path names the assistant", () => {
  expect(externalMcpPath(id)).toBe(`/mcp/a/${id}`);
});

test("the MCP URL joins the base and the path with one slash", () => {
  for (const base of [
    "https://api.example.com",
    "https://api.example.com/",
    "https://api.example.com//",
  ])
    expect(externalMcpUrl(base, id)).toBe(`https://api.example.com/mcp/a/${id}`);
});

test("an OAuth resource names an assistant only when it is exactly its MCP URL", () => {
  const base = "https://api.example.com";
  expect(externalMcpAssistantId(base, `${base}/mcp/a/${id}`)).toBe(id);
  for (const resource of [
    `${base}/mcp/a/${id}/`,
    `${base}/mcp/a/${id.toUpperCase()}`,
    `${base}/mcp/a/not-an-id`,
    `https://other.example.com/mcp/a/${id}`,
    `${base}/mcp`,
  ])
    expect(externalMcpAssistantId(base, resource)).toBeUndefined();
});

test("the protected-resource metadata URL inserts the well-known path before the resource path", () => {
  expect(externalMcpResourceMetadataUrl("https://api.example.com/", id)).toBe(
    `https://api.example.com/.well-known/oauth-protected-resource/mcp/a/${id}`,
  );
});

test("a base with a path keeps its path", () => {
  expect(externalMcpUrl("https://example.com/substrate/", id)).toBe(
    `https://example.com/substrate/mcp/a/${id}`,
  );
});
