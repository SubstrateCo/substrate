import { externalMcpUrl, museSetupPrompt } from "./setup-prompt";
import { expect, test } from "bun:test";

test("the Muse setup prompt names the server's MCP endpoint and never carries a key", () => {
  const mcpUrl = externalMcpUrl("https://app.example.com");
  expect(mcpUrl).toBe("https://app.example.com/mcp");
  const prompt = museSetupPrompt({ mcpUrl });
  expect(prompt).toContain(`MCP server at ${mcpUrl} with bearer authentication`);
  expect(prompt).not.toMatch(/sbx_/);
});
