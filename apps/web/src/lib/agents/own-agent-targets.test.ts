import { ownAgentTargets } from "./own-agent-targets";
import { describe, expect, test } from "bun:test";

const here = "org-1";
type Extra = { enabled?: boolean; organizationId?: string };
const agent = (id: string, name: string, extra: Extra = {}) => ({
  id,
  name,
  avatar: "avatar",
  enabled: extra.enabled ?? true,
  organizationId: extra.organizationId ?? here,
});
const assistant = (id: string, name: string, extra: Extra = {}) => ({
  ...agent(id, name, extra),
  provider: "muse" as const,
});

describe("ownAgentTargets", () => {
  test("lists agents and assistants together by name", () => {
    const targets = ownAgentTargets(
      here,
      [agent("a1", "Release helper"), agent("a2", "Archivist")],
      [assistant("x1", "Muse at work")],
    );
    expect(targets.map((target) => target.name)).toEqual([
      "Archivist",
      "Muse at work",
      "Release helper",
    ]);
  });

  test("marks each target's kind and the assistant's provider", () => {
    const targets = ownAgentTargets(here, [agent("a1", "Helper")], [assistant("x1", "Muse")]);
    expect(targets).toEqual([
      { id: "a1", name: "Helper", avatar: "avatar", kind: "agent", provider: null },
      { id: "x1", name: "Muse", avatar: "avatar", kind: "assistant", provider: "muse" },
    ]);
  });

  test("leaves out disabled ones and ones of another workspace", () => {
    const targets = ownAgentTargets(
      here,
      [
        agent("a1", "Off", { enabled: false }),
        agent("a2", "Elsewhere", { organizationId: "org-2" }),
      ],
      [
        assistant("x1", "Off", { enabled: false }),
        assistant("x2", "Elsewhere", { organizationId: "org-2" }),
        assistant("x3", "On"),
      ],
    );
    expect(targets.map((target) => target.id)).toEqual(["x3"]);
  });

  test("offers nothing while both lists load", () => {
    expect(ownAgentTargets(here, undefined, undefined)).toEqual([]);
  });
});
