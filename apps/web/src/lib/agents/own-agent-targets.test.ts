import { defaultExecutionLimits, type AgentView } from "@substrate/contracts/agents";

import { ownAgentTargets } from "./own-agent-targets";
import { describe, expect, test } from "bun:test";

const here = "org-1";
type Extra = { enabled?: boolean; organizationId?: string };
const common = (id: string, name: string, extra: Extra) => ({
  id,
  name,
  instructions: "",
  avatar: "avatar",
  disabledApps: [],
  enabled: extra.enabled ?? true,
  organizationId: extra.organizationId ?? here,
});
const agent = (id: string, name: string, extra: Extra = {}): AgentView => ({
  ...common(id, name, extra),
  kind: "harness",
  harness: "opencode",
  maxConcurrentTurns: 3,
  executionLimits: defaultExecutionLimits,
  isDefault: false,
  substrateGuide: true,
});
const connection = (lastSeenAt: string | null) => ({
  kind: "key" as const,
  connectedAt: null,
  keyPrefix: "sbx_abcdefgh",
  keyCreatedAt: "2026-12-01T10:00:00.000Z",
  lastSeenAt,
  signalUrl: "missing" as const,
  webhook: null,
  eventSubscriptions: { active: 0, refreshBefore: null },
});
const assistant = (
  id: string,
  name: string,
  extra: Extra & { lastSeenAt?: string | null } = {},
): AgentView => ({
  ...common(id, name, extra),
  kind: "external",
  label: null,
  provider: "muse" as const,
  verifiedAt: null,
  connection: connection(
    extra.lastSeenAt === undefined ? "2026-12-01T10:05:00.000Z" : extra.lastSeenAt,
  ),
});

describe("ownAgentTargets", () => {
  test("lists agents of both kinds from the one list, by name", () => {
    const targets = ownAgentTargets(here, [
      agent("a1", "Release helper"),
      assistant("x1", "Muse at work"),
      agent("a2", "Archivist"),
    ]);
    expect(targets.map((target) => target.name)).toEqual([
      "Archivist",
      "Muse at work",
      "Release helper",
    ]);
  });

  test("marks each target's kind, the assistant's provider and whether it connected", () => {
    const targets = ownAgentTargets(here, [agent("a1", "Helper"), assistant("x1", "Muse")]);
    expect(targets).toEqual([
      {
        id: "a1",
        name: "Helper",
        avatar: "avatar",
        kind: "agent",
        provider: null,
        connected: true,
      },
      {
        id: "x1",
        name: "Muse",
        avatar: "avatar",
        kind: "assistant",
        provider: "muse",
        connected: true,
      },
    ]);
  });

  test("offers an assistant that is on but has not connected yet, marked as such", () => {
    const targets = ownAgentTargets(here, [assistant("x1", "New Muse", { lastSeenAt: null })]);
    expect(targets.map((target) => [target.id, target.connected])).toEqual([["x1", false]]);
  });

  test("leaves out ones that are off and ones of another workspace", () => {
    const targets = ownAgentTargets(here, [
      agent("a1", "Off", { enabled: false }),
      agent("a2", "Elsewhere", { organizationId: "org-2" }),
      assistant("x1", "Off", { enabled: false }),
      assistant("x2", "Elsewhere", { organizationId: "org-2" }),
      assistant("x3", "On"),
    ]);
    expect(targets.map((target) => target.id)).toEqual(["x3"]);
  });

  test("offers nothing while the list loads", () => {
    expect(ownAgentTargets(here, undefined)).toEqual([]);
  });
});
