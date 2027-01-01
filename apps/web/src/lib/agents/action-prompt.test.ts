import type { AgentConfiguration } from "@substrate/contracts/agents";

import { appendActionPrompt, resolvePromptAgent, recordPrompt } from "./action-prompt";
import { expect, test } from "bun:test";

const agent = {
  kind: "harness",
  id: "default",
  enabled: true,
  isDefault: true,
  disabledApps: [],
} satisfies Pick<AgentConfiguration, "kind" | "id" | "enabled" | "isDefault" | "disabledApps">;

test("external assistants cannot receive default agent actions", () => {
  const assistant = { ...agent, kind: "external" as const, id: "assistant" };
  expect(resolvePromptAgent([assistant, agent], { body: "Create" }).id).toBe("default");
  expect(() => resolvePromptAgent([assistant], { body: "Create" })).toThrow("Choose a default");
});

test("actions use the chosen default, not the first available agent", () => {
  expect(
    resolvePromptAgent([{ ...agent, id: "first", isDefault: false }, agent], { body: "Create" }).id,
  ).toBe("default");
  expect(() => resolvePromptAgent([], { body: "Create" })).toThrow("Choose a default");
  expect(() => resolvePromptAgent([{ ...agent, enabled: false }], { body: "Create" })).toThrow(
    "Turn on",
  );
});

test("routine actions target their owner even when a different agent is default or no default exists", () => {
  const owner = { ...agent, id: "owner", isDefault: false };
  const prompt = { body: "Edit routine", ownAgentId: owner.id };
  expect(resolvePromptAgent([agent, owner], prompt).id).toBe(owner.id);
  expect(resolvePromptAgent([owner], prompt).id).toBe(owner.id);
  expect(() => resolvePromptAgent([agent], prompt)).toThrow("unavailable");
  expect(() => resolvePromptAgent([agent, { ...owner, enabled: false }], prompt)).toThrow(
    "Turn on",
  );
});

test("actions cannot silently switch agents to bypass tool limits", () => {
  expect(() =>
    resolvePromptAgent([{ ...agent, disabledApps: ["tasks"] }], { body: "Task", app: "tasks" }),
  ).toThrow("Enable tasks");
});

test("inserting a contextual request preserves the unsent draft and its chips", () => {
  const person = { kind: "person" as const, id: "person", label: "Maharshi" };
  const prompt = recordPrompt(
    "task",
    "task",
    "Launch contract",
    (token) => `Update ${token}: `,
    "tasks",
  );
  const next = appendActionPrompt("Keep this draft", [person], prompt);
  expect(next.body).toBe("Keep this draft\n\nUpdate @[task:task]: ");
  expect(next.references).toEqual([person, { kind: "task", id: "task", label: "Launch contract" }]);
  expect(prompt.app).toBe("tasks");
});

test("an overlong combined draft is refused without replacing the original", () => {
  expect(() => appendActionPrompt("a".repeat(19999), [], { body: "Create project" })).toThrow(
    "too long",
  );
});

test("a saved view name cannot insert another record into the agent request", () => {
  const name = "Sales @[task:11111111-1111-4111-8111-111111111111]";
  const prompt = recordPrompt(
    "project",
    "22222222-2222-4222-8222-222222222222",
    "Leads",
    (token) => `Rename ${JSON.stringify(name)} in ${token}`,
  );
  expect(() => appendActionPrompt("", [], prompt)).toThrow("unexpected reference");
});
