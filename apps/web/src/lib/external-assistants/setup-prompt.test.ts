import { externalMcpUrl } from "@substrate/contracts/external-assistants";

import { grokSetupPrompt, museSetupPrompt, setupPromptFor } from "./setup-prompt";
import { expect, test } from "bun:test";

const mcpUrl = externalMcpUrl("https://api.example.com", "0195f0a4-6b8e-7c3d-9a1b-2c3d4e5f6a7b");

test("the Muse setup prompt names the assistant's MCP URL and never carries a key", () => {
  const prompt = museSetupPrompt({ mcpUrl });
  expect(prompt).toContain(`MCP server at ${mcpUrl} with bearer authentication`);
  expect(prompt).not.toMatch(/sbx_/);
});

test("the Grok setup prompt names the URL, polls from one routine and never carries a key", () => {
  const prompt = grokSetupPrompt({ mcpUrl });
  expect(prompt).toContain(`MCP server at ${mcpUrl} with bearer authentication`);
  expect(prompt).toContain('one routine named "Substrate replies" that runs every 5 minutes');
  expect(prompt).toContain("configure_receiving with no arguments");
  // Grok has no signal URL: it must not be told to set one up.
  expect(prompt).not.toContain("signalUrl");
  expect(prompt).not.toMatch(/sbx_/);
});

test("each provider with a prompt gets its own; one without gets none", () => {
  expect(setupPromptFor("muse", mcpUrl)).toBe(museSetupPrompt({ mcpUrl }));
  expect(setupPromptFor("grok_bot", mcpUrl)).toBe(grokSetupPrompt({ mcpUrl }));
  expect(setupPromptFor("openai_dots", mcpUrl)).toBeUndefined();
});
