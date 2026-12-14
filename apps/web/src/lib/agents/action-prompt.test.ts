import type { AgentConfiguration } from "@substrate/contracts/agents";

import { appendActionPrompt, defaultPromptAgent, recordPrompt } from "./action-prompt";
import { expect, test } from "bun:test";

const agent = {
  id: "default",
  enabled: true,
  isDefault: true,
  disabledApps: [],
} satisfies Pick<AgentConfiguration, "id" | "enabled" | "isDefault" | "disabledApps">;

test("actions use the chosen default, not the first available agent", () => {
  expect(
    defaultPromptAgent([{ ...agent, id: "first", isDefault: false }, agent], { body: "Create" }).id,
  ).toBe("default");
  expect(() => defaultPromptAgent([], { body: "Create" })).toThrow("Choose a default");
  expect(() => defaultPromptAgent([{ ...agent, enabled: false }], { body: "Create" })).toThrow(
    "Turn on",
  );
});

test("actions cannot silently switch agents to bypass tool or own-work limits", () => {
  expect(() =>
    defaultPromptAgent([{ ...agent, disabledApps: ["crm"] }], { body: "Deal", app: "crm" }),
  ).toThrow("Enable crm");
  expect(() => defaultPromptAgent([agent], { body: "Edit routine", ownAgentId: "other" })).toThrow(
    "another agent",
  );
});

test("inserting a contextual request preserves the unsent draft and its chips", () => {
  const person = { kind: "person" as const, id: "person", label: "Maharshi" };
  const prompt = recordPrompt(
    "deal",
    "deal",
    "Launch contract",
    (token) => `Update ${token}: `,
    "crm",
  );
  const next = appendActionPrompt("Keep this draft", [person], prompt);
  expect(next.body).toBe("Keep this draft\n\nUpdate @[deal:deal]: ");
  expect(next.references).toEqual([person, { kind: "deal", id: "deal", label: "Launch contract" }]);
  expect(prompt.app).toBe("crm");
});

test("an overlong combined draft is refused without replacing the original", () => {
  expect(() => appendActionPrompt("a".repeat(19999), [], { body: "Create project" })).toThrow(
    "too long",
  );
});
