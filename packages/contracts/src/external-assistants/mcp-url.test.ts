import { externalMcpPath, externalMcpUrl } from "./mcp-url.ts";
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

test("a base with a path keeps its path", () => {
  expect(externalMcpUrl("https://example.com/substrate/", id)).toBe(
    `https://example.com/substrate/mcp/a/${id}`,
  );
});
