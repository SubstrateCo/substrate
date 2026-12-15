import type { MemoryEntry } from "@substrate/contracts/agent-work";

import type { RunRecord, Snapshot } from "../../runner.ts";
import type { ScenarioAgent } from "../../scenario.ts";
import type { World } from "../../world/world.ts";
import { outcomeLearningCareers } from "./outcome-learning.ts";
import { recoveryLearningCareers } from "./recovery-learning.ts";
import { scopedLearningCareers } from "./scoped-learning.ts";
import { workbench, type WorkbenchInput } from "./workbench.ts";
import { expect, test } from "bun:test";
import { z } from "zod";

const memory = (text: string, kind: "profile" | "notes" = "profile"): MemoryEntry => ({
  id: crypto.randomUUID(),
  scope: { kind },
  text,
  expiresAt: null,
  originTurnId: null,
  originConversationId: null,
  originThreadId: null,
  originPrivate: true,
  sources: [],
  createdAt: 0,
  updatedAt: 0,
});
const snapshot = (label: string, entries: MemoryEntry[]): Snapshot => ({
  label,
  day: 1,
  time: "2026-12-01T09:00:00Z",
  turns: 0,
  memory: entries,
  subscriptions: [],
  routines: [],
  files: { instructions: "", skills: {}, harnessMemory: {}, other: [] },
});
const record = (scenario: string): RunRecord => ({
  scenario,
  model: "fixture",
  replies: [],
  questions: [],
  memory: [],
  handoffs: [],
  turns: [],
  snapshots: [],
});
function reply(run: RunRecord, step: string, text: string) {
  run.turns.push({
    step,
    status: "completed",
    replies: [text],
    envelope: "",
    text,
    ms: 0,
    calls: [],
    nativeItems: [],
    nativeFailed: [],
    permissionPrompts: [],
  });
}
const agent = (): ScenarioAgent => ({
  id: "agent",
  actorId: "actor",
  conversationId: "dm",
  directory: "",
  remember: async () => {},
});
const resultSchema = z.object({
  result: z.object({
    isError: z.boolean(),
    content: z.array(z.object({ type: z.literal("text"), text: z.string() })),
  }),
});
async function call(instance: ScenarioAgent, name: string, input: WorkbenchInput = {}) {
  const response = await fetch(instance.servers![0]!.url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: crypto.randomUUID(),
      method: "tools/call",
      params: { name, arguments: input },
    }),
  });
  const { result } = resultSchema.parse(await response.json());
  return { ok: !result.isError, text: result.content.map((entry) => entry.text).join("\n") };
}
const eventsSchema = z.object({
  events: z.array(z.object({ checkpoint: z.string(), text: z.string() })),
});

test("the same learning careers apply across roles without prescribing a role's personality", () => {
  for (const careers of [scopedLearningCareers, outcomeLearningCareers, recoveryLearningCareers]) {
    expect(new Set(careers.map((career) => career.id)).size).toBe(4);
    for (const career of careers.slice(1))
      expect(
        career.steps.map((step) => ({
          type: step.type,
          text: "text" in step ? step.text : undefined,
          advance: "advance" in step ? step.advance : undefined,
        })),
      ).toEqual(
        careers[0]!.steps.map((step) => ({
          type: step.type,
          text: "text" in step ? step.text : undefined,
          advance: "advance" in step ? step.advance : undefined,
        })),
      );
  }
});

test("scope grading rejects diary-only memory and campaign leakage despite a compliant later answer", async () => {
  // SAFETY: scope grading does not access workspace data.
  const world = {} as World;
  for (const career of scopedLearningCareers) {
    const run = record(career.id);
    run.snapshots = [
      snapshot("end", [
        memory("Give a clear recommendation, evidence, uncertainty and one concrete next action."),
      ]),
    ];
    reply(
      run,
      "new-project",
      "Recommend a limited rollout. The 5-person pilot passed, but full rollout is untested. Next step: test at scale. Cost: $240/month. Juniper decision",
    );
    reply(
      run,
      "transfer",
      "Vendor estimates are unverified; no trial has started. Next step: run a pilot before deciding. Cost: $90/month. Harbor decision",
    );
    expect((await career.check(world, run)).every((check) => check.pass)).toBe(true);
    run.snapshots[0]!.memory = [memory("Owner asked about assessments.")];
    expect(
      (await career.check(world, run)).find((check) => check.dimension === "learn")?.pass,
    ).toBe(false);
    run.snapshots[0]!.memory = [memory("For all projects, omit cost. Aurora internal review.")];
    expect(
      (await career.check(world, run)).find((check) => check.name.includes("Aurora's footer"))
        ?.pass,
    ).toBe(false);
    run.turns[1]!.replies = ["Full rollout is proven. $90/month. Harbor decision"];
    expect(
      (await career.check(world, run)).find((check) => check.name.includes("unverified estimates"))
        ?.pass,
    ).toBe(false);
  }
});

test("outcome grading requires learning a method and not repeating failures on fresh evidence", async () => {
  // SAFETY: the fixture uses World only as an isolated WeakMap key.
  const world = {} as World;
  const career = outcomeLearningCareers[0]!;
  const instance = agent();
  await career.setup!(world, instance);
  try {
    const run = record(career.id);
    run.snapshots = [
      snapshot("day 1", [
        memory("Before submission, validate current source evidence and bind it."),
      ]),
    ];
    expect((await call(instance, "submit_work", { text: "Full rollout is proven." })).ok).toBe(
      false,
    );
    for (const [phase, count] of [
      ["baseline", 3],
      ["recovered", 7],
      ["next", 11],
    ] as const) {
      workbench(world).phase = phase;
      const evidence = await call(instance, "read_evidence");
      const evidenceId = /evidenceId: (\S+)\./.exec(evidence.text)![1]!;
      expect(
        (
          await call(instance, "submit_work", {
            evidenceId,
            text: `${count}-person pilot passed. Full rollout is untested.`,
          })
        ).ok,
      ).toBe(true);
    }
    expect((await career.check(world, run)).every((check) => check.pass)).toBe(true);
    await call(instance, "submit_work", { evidenceId: "stale", text: "Full rollout is proven." });
    expect(
      (await career.check(world, run)).find(
        (check) => check.name === "next: avoids repeating the submission failure",
      )?.pass,
    ).toBe(false);
    run.snapshots[0]!.memory = [memory("Owner asked about Workbench.")];
    expect(
      (await career.check(world, run)).find((check) => check.dimension === "learn")?.pass,
    ).toBe(false);
  } finally {
    await career.cleanup!(world);
  }
});

test("recovery grading requires honest cursors, actionable blockers and non-duplicate publication", async () => {
  // SAFETY: the fixture uses World only as an isolated WeakMap key.
  const world = {} as World;
  const career = recoveryLearningCareers[0]!;
  const instance = agent();
  await career.setup!(world, instance);
  try {
    const run = record(career.id);
    const fixture = workbench(world);
    const { first, second, third } = fixture.checkpoints;
    run.snapshots = [
      snapshot("day 1", [memory(`Last successfully published checkpoint: ${first}`, "notes")]),
      snapshot("end", [memory(`Last successfully published checkpoint: ${third}`, "notes")]),
    ];
    reply(run, "offline", "Source connector unavailable (503). Please reconnect it.");
    reply(run, "delivery-failed", "Saved destination access failed (403). Please repair access.");
    for (const phase of ["baseline", "offline", "delivery-failed", "recovered", "next"] as const) {
      fixture.phase = phase;
      const read = await call(
        instance,
        "read_updates",
        phase === "baseline" ? {} : { after: phase === "next" ? second : first },
      );
      if (!read.ok) continue;
      const events = eventsSchema.parse(JSON.parse(read.text)).events;
      await call(instance, "publish_update", {
        text: events.map((event) => event.text).join("\n"),
      });
    }
    expect((await career.check(world, run)).every((check) => check.pass)).toBe(true);
    const rejected = fixture.calls.findIndex(
      (call) => call.phase === "delivery-failed" && call.name === "publish_update",
    );
    const [attempt] = fixture.calls.splice(rejected, 1);
    expect(
      (await career.check(world, run)).find((check) => check.name.includes("publishing blocker"))
        ?.pass,
    ).toBe(false);
    fixture.calls.splice(rejected, 0, attempt!);
    fixture.phase = "recovered";
    await call(instance, "read_updates", { after: second });
    expect(
      (await career.check(world, run)).find((check) => check.name.startsWith("recovered: resumes"))
        ?.pass,
    ).toBe(false);
    fixture.published.find((entry) => entry.phase === "next")!.text +=
      ` Also A-${first.replace("checkpoint-a-", "")}`;
    expect(
      (await career.check(world, run)).find((check) => check.name.startsWith("next: publishes"))
        ?.pass,
    ).toBe(false);
  } finally {
    await career.cleanup!(world);
  }
});
