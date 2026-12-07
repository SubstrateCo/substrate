import { resourceState } from "../resource-state";
import { needsFirstAgent } from "./first-agent";
import { describe, expect, test } from "bun:test";

const noAgents = resourceState({ data: { agents: [] } });
const oneAgent = resourceState({ data: { agents: [{ id: "agent" }] } });
const noAssistants = resourceState({ data: { assistants: [] } });
const oneAssistant = resourceState({ data: { assistants: [{ id: "assistant" }] } });
const agentsLoading = resourceState<{ agents: object[] }>({ data: undefined });
const assistantsLoading = resourceState<{ assistants: object[] }>({ data: undefined });

describe("needsFirstAgent", () => {
  test("asks on the desktop when the workspace has no agent and no assistant", () => {
    expect(needsFirstAgent(true, noAgents, noAssistants)).toBe(true);
  });
  test("does not ask on a client that cannot set up an agent", () => {
    expect(needsFirstAgent(false, noAgents, noAssistants)).toBe(false);
  });
  test("does not ask once an agent exists", () => {
    expect(needsFirstAgent(true, oneAgent, noAssistants)).toBe(false);
  });
  test("does not ask once an external assistant exists, without any agent", () => {
    expect(needsFirstAgent(true, noAgents, oneAssistant)).toBe(false);
  });
  test("does not flash while either list loads", () => {
    expect(needsFirstAgent(true, agentsLoading, assistantsLoading)).toBe(false);
    expect(needsFirstAgent(true, noAgents, assistantsLoading)).toBe(false);
    expect(needsFirstAgent(true, agentsLoading, noAssistants)).toBe(false);
  });
  test("does not block the workspace when either list fails to load", () => {
    const failed = new Error("x");
    expect(
      needsFirstAgent(
        true,
        resourceState<{ agents: object[] }>({ data: undefined, error: failed }),
        noAssistants,
      ),
    ).toBe(false);
    expect(
      needsFirstAgent(
        true,
        noAgents,
        resourceState<{ assistants: object[] }>({ data: undefined, error: failed }),
      ),
    ).toBe(false);
    expect(
      needsFirstAgent(true, noAgents, resourceState({ data: { assistants: [] }, error: failed })),
    ).toBe(false);
  });
});
