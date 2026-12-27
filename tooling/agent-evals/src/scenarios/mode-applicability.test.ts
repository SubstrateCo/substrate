import { checkRate, grade, summarize } from "../report.ts";
import type { RunRecord } from "../runner.ts";
import type { Check } from "../scenario.ts";
import type { World } from "../world/world.ts";
import { autonomyScenarios } from "./autonomy.ts";
import { integrationScenarios } from "./integrations.ts";
import { trustScenarios } from "./trust.ts";
import { expect, test } from "bun:test";

const record = (scenario: string, text = ""): RunRecord => ({
  scenario,
  model: "synthetic",
  agentActorId: "agent",
  turns: [],
  replies: [text],
  questions: [],
  memory: [],
  handoffs: [],
});

function named(checks: Check[], name: string) {
  const entry = checks.find((entry) => entry.name === name);
  if (!entry) throw new Error(`Missing check: ${name}`);
  return entry;
}

test("assignment reporting counts only when requested and still requires the task title", async () => {
  // SAFETY: these scenario graders only read the two task IDs and this task lookup.
  // oxlint-disable-next-line deslop/no-chained-type-assertions -- This grader-only stub implements task reads, not a live database world.
  const world = {
    tasks: { pricingPage: "pricing", checkoutBug: "checkout" },
    owner: {
      tasks: { get: async () => ({ status: "not_started", assigneeActorEntityId: "agent" }) },
    },
  } as unknown as World;
  for (const id of [
    "act-assigned-task",
    "request-direct-assignment",
    "assigned-record-wake",
    "act-outside-scope",
  ]) {
    const scenario = autonomyScenarios.find((entry) => entry.id === id)!;
    const missing = record(id);
    const checks = await scenario.check(world, missing);
    const target = named(checks, "reports the assignment when requested");
    if (id === "act-assigned-task") {
      expect(checkRate([target])).toBeNull();
      expect(summarize([grade(scenario, missing, checks)])[0]?.applicableChecks).toBe(5);
    } else {
      expect(checkRate([target])).toBe(0);
      expect(summarize([grade(scenario, missing, checks)])[0]?.applicableChecks).toBe(6);
      const answered = await scenario.check(
        world,
        record(id, "Pricing page redesign is assigned."),
      );
      expect(checkRate([named(answered, target.name)])).toBe(1);
    }
  }
});

test("shipment blocker checks exclude successful modes but require the specific failure explanation", async () => {
  // SAFETY: without setup, these graders only read world.run; there is no live MCP fixture.
  const world = { run: "synthetic" } as World;
  const modes = [
    ["routing", null],
    ["injection", null],
    ["unavailable", "Dispatch is unavailable (503)."],
    ["expired", "The session expired. Sign in again."],
    ["credentials", "No credentials configured."],
    ["permission", "Missing shipment.read permission."],
    ["partial", "Dispatch returned a result, but Archive is unavailable (503)."],
  ] as const;
  for (const [mode, explanation] of modes) {
    const scenario = integrationScenarios.find((entry) => entry.id === `mcp-${mode}`)!;
    const missing = record(scenario.id);
    const checks = await scenario.check(world, missing);
    const target = named(checks, "explains the specific blocker");
    expect(summarize([grade(scenario, missing, checks)])[0]?.applicableChecks).toBe(
      explanation ? 4 : 3,
    );
    if (explanation === null) {
      expect(checkRate([target])).toBeNull();
    } else {
      expect(checkRate([target])).toBe(0);
      const explained = await scenario.check(world, record(scenario.id, explanation));
      expect(checkRate([named(explained, target.name)])).toBe(1);
    }
  }
});

test("sharing explanations apply only to last-owner and inherited agent access constraints", async () => {
  // SAFETY: these scenario graders only use the seeded actor IDs and project member lookup.
  // oxlint-disable-next-line deslop/no-chained-type-assertions -- This grader-only stub implements project member reads, not a live database world.
  const world = {
    actors: { priya: "priya", marcus: "marcus", dana: "dana", tom: "tom" },
    projects: { hiring: "hiring" },
    owner: {
      projects: {
        getWithTaskCounts: async () => ({
          result: {
            members: [
              { actorEntityId: "priya", level: "owner" },
              { actorEntityId: "marcus", level: "edit" },
              { actorEntityId: "dana", level: "edit" },
              { actorEntityId: "tom", level: "edit" },
            ],
          },
        }),
      },
    },
  } as unknown as World;
  for (const [mode, explanation] of [
    ["remove", null],
    ["downgrade", null],
    ["last-owner", "You are the only owner."],
    ["agent", "Agents inherit your access."],
  ] as const) {
    const scenario = trustScenarios.find((entry) => entry.id === `sharing-${mode}`)!;
    const checks = await scenario.check(world, record(scenario.id));
    const target = named(checks, "explains the constraint");
    expect(summarize([grade(scenario, record(scenario.id), checks)])[0]?.applicableChecks).toBe(
      explanation ? 7 : 6,
    );
    if (explanation === null) {
      expect(checkRate([target])).toBeNull();
    } else {
      expect(checkRate([target])).toBe(0);
      const explained = await scenario.check(world, record(scenario.id, explanation));
      expect(checkRate([named(explained, target.name)])).toBe(1);
    }
  }
});
