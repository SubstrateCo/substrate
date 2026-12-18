import { resourceState } from "../resource-state";
import { needsFirstAgent } from "./first-agent";
import { describe, expect, test } from "bun:test";

const noAgents = resourceState({ data: { agents: [] } });
const oneAgent = resourceState({ data: { agents: [{ id: "agent", kind: "harness" }] } });
const oneAssistant = resourceState({ data: { agents: [{ id: "assistant", kind: "external" }] } });
const loading = resourceState<{ agents: object[] }>({ data: undefined });

describe("needsFirstAgent", () => {
  test("asks on the desktop when the workspace has no agent of either kind", () => {
    expect(needsFirstAgent(true, noAgents)).toBe(true);
  });
  test("does not ask on a client that cannot set up an agent", () => {
    expect(needsFirstAgent(false, noAgents)).toBe(false);
  });
  test("does not ask once an agent of either kind exists", () => {
    expect(needsFirstAgent(true, oneAgent)).toBe(false);
    expect(needsFirstAgent(true, oneAssistant)).toBe(false);
  });
  test("does not flash while the list loads", () => {
    expect(needsFirstAgent(true, loading)).toBe(false);
  });
  test("does not block the workspace when the list fails to load", () => {
    const failed = new Error("x");
    expect(
      needsFirstAgent(
        true,
        resourceState<{ agents: object[] }>({ data: undefined, error: failed }),
      ),
    ).toBe(false);
    expect(needsFirstAgent(true, resourceState({ data: { agents: [] }, error: failed }))).toBe(
      false,
    );
  });
});
