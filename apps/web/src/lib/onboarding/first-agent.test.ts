import { resourceState } from "../resource-state";
import { needsFirstAgent } from "./first-agent";
import { describe, expect, test } from "bun:test";

const none = { agents: [] };
const one = { agents: [{ id: "agent" }] };

describe("needsFirstAgent", () => {
  test("asks on the desktop when the workspace has no agents", () => {
    expect(needsFirstAgent(true, resourceState({ data: none }))).toBe(true);
  });
  test("does not ask on a client that cannot set up an agent", () => {
    expect(needsFirstAgent(false, resourceState({ data: none }))).toBe(false);
  });
  test("does not ask once an agent exists", () => {
    expect(needsFirstAgent(true, resourceState({ data: one }))).toBe(false);
  });
  test("does not block the workspace while agents load or fail to load", () => {
    expect(needsFirstAgent(true, resourceState<typeof none>({ data: undefined }))).toBe(false);
    expect(
      needsFirstAgent(true, resourceState<typeof none>({ data: undefined, error: new Error("x") })),
    ).toBe(false);
    expect(needsFirstAgent(true, resourceState({ data: none, error: new Error("x") }))).toBe(false);
  });
});
