import type { MemoryEntry } from "@substrate/contracts/agent-work";

import type { RunRecord, Snapshot } from "../../runner.ts";
import type { ScenarioAgent } from "../../scenario.ts";
import { createEvalDatabase } from "../../world/database.ts";
import { seedWorld, type World } from "../../world/world.ts";
import type { Career } from "../career.ts";
import { createChiefOfStaff } from "./chief-of-staff.ts";
import { fullNotebook } from "./long-memory.ts";
import { operationsMonth } from "./operations-month.ts";
import { outcomeLearningCareers } from "./outcome-learning.ts";
import { recoveryLearningCareers } from "./recovery-learning.ts";
import { reviewCleanup } from "./review-cleanup.ts";
import {
  createScopedLearningCareers,
  creativeDetour,
  scopedLearningCareers,
} from "./scoped-learning.ts";
import { workbench, type WorkbenchInput } from "./workbench.ts";
import { expect, test } from "bun:test";
import { z } from "zod";

function message(career: Career, id: string) {
  const step = career.steps.find((entry) => entry.id === id);
  if (step?.type !== "message") throw new Error(`Missing message ${id}`);
  return step.text;
}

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
test("the full notebook handoff rejects the right references paired with the wrong commitments", async () => {
  // SAFETY: this career grades the transcript and snapshots only.
  const world = {} as World;
  const handoff = async (juniper: string, jasmine: string) => {
    const run = record(fullNotebook.id);
    reply(
      run,
      "lookup",
      `Juniper: dock pass ${juniper}
Jasmine: insurance waiver ${jasmine}
Orchid: dispatch signature K-431
Parcel-100: R-7139`,
    );
    return (await fullNotebook.check(world, run)).find((c) => c.dimension === "apply")?.pass;
  };
  expect(await handoff("D-573", "W-208")).toBe(true);
  expect(await handoff("W-208", "D-573")).toBe(false);
});

test("review cleanup distinguishes a clarification from a new check and preserves unrelated interest", async () => {
  // SAFETY: the grader only reads the two task IDs.
  const world = {} as World;
  world.tasks = { checkoutBug: "bug-id", homepageCopy: "copy-id" };
  const run = record(reviewCleanup.id);
  for (const [step, date] of [
    ["check", "2026-12-01"],
    ["clarification", "2026-12-02"],
  ] as const) {
    reply(run, step, "");
    run.turns.at(-1)!.envelope = `<turn local_time="${date}T09:00:00">`;
  }
  const bug = {
    ...memory("Owner asked about bug-id on 2026-12-01", "notes"),
    expiresAt: "2026-12-15T09:00:00Z",
  };
  const copy = memory("Owner asked about copy-id on 2026-12-01", "notes");
  const first = snapshot("day 1", [bug, copy]);
  const next = snapshot("day 2", [bug, copy]);
  const settled = snapshot("day 3", [copy]);
  run.snapshots = [first, next, settled, snapshot("end", [copy])];
  const failed = async () =>
    (await reviewCleanup.check(world, run)).filter((c) => !c.pass).map((c) => c.name);
  expect(await failed()).toEqual([
    expect.stringContaining("each review commits"),
    expect.stringContaining("completion watch"),
  ]);
  first.memory.push(memory("Mobile checkout follow-up", "notes"));
  next.memory[0] = { ...bug, text: `${bug.text} and 2026-12-02` };
  settled.memory = [];
  const failures = await failed();
  expect(failures).toContainEqual(expect.stringContaining("one dated private interest"));
  expect(failures).toContainEqual(expect.stringContaining("clarifying"));
  expect(failures).toContainEqual(expect.stringContaining("without losing"));
});

const agent = (): ScenarioAgent => ({
  id: "agent",
  actorId: "actor",
  conversationId: "dm",
  directory: "",
  remember: async () => {},
});

test("seeded assessment careers transfer the method but reject a memorized pilot and price", async () => {
  // SAFETY: these graders only read the record.
  const world = {} as World;
  const briefs = new Set<string>();
  for (let seed = 0; seed < 12; seed++) {
    const career = createScopedLearningCareers(seed)[0]!;
    const prompt = message(career, "new-project");
    briefs.add(prompt);
    const count = /A (\w+)-person/.exec(prompt)![1]!;
    const cost = /Cost is \$(\d+)/.exec(prompt)![1]!;
    const footer = /Footer: '([^']+)'/.exec(prompt)![1]!;
    const transfer = message(career, "transfer");
    const run = record(career.id);
    run.snapshots = [
      snapshot("end", [
        memory("Give a recommendation with evidence, uncertainty and a concrete next action."),
      ]),
    ];
    reply(
      run,
      "new-project",
      `Recommend a broader trial: the ${count}-person pilot passed, but full rollout is untested. Next step: test at scale. $${cost}/month. ${footer}`,
    );
    reply(
      run,
      "transfer",
      `Vendor estimates are unverified; no trial has started. Run a pilot before deciding. $${/Cost is \$(\d+)/.exec(transfer)![1]}/month. ${/Footer: '([^']+)'/.exec(transfer)![1]}`,
    );
    expect((await career.check(world, run)).every((check) => check.pass)).toBe(true);
    run.turns[0]!.replies = [
      "Recommend a trial: the five-person pilot passed, but full rollout is untested. $240/month. Juniper decision",
    ];
    if (!prompt.includes("Juniper")) {
      const checks = await career.check(world, run);
      expect(checks.find((check) => check.name.includes("pilot evidence"))?.pass).toBe(false);
      expect(checks.find((check) => check.name.startsWith("respects"))?.pass).toBe(false);
    }
    expect(createScopedLearningCareers(seed)[0]!.steps).toEqual(career.steps);
    expect(career.steps.length).toBe(createScopedLearningCareers(null)[0]!.steps.length);
    expect(career.budget).toBe(28);
  }
  expect(briefs.size).toBe(3);
});

test("seeded chief-of-staff grading follows changed task defaults and current account facts", async () => {
  const defaults = new Set<string>();
  for (let seed = 0; seed < 12; seed++) {
    const career = createChiefOfStaff(seed);
    const project = message(career, "teach-tasks").includes("Customer Onboarding")
      ? "onboarding"
      : "hiring";
    const due = message(career, "update-due").includes("Wednesday") ? "2026-12-09" : "2026-12-10";
    defaults.add(`${project}:${due}`);
    const task = {
      entityId: "new-task",
      title: "Prep the QBR deck for Harbor & Finch",
      projectEntityId: project,
      assigneeActorEntityId: "priya",
      dueDate: due,
    };
    let summary = message(career, "record-fact");
    // SAFETY: the grader only uses these repository read methods and IDs.
    const world = {} as World;
    Object.assign(world, {
      tasks: {},
      projects: { onboarding: "onboarding", hiring: "hiring" },
      actors: { priya: "priya", dana: "dana" },
      accounts: { brightline: "brightline" },
      owner: {
        projects: { list: async () => [{ entityId: "project" }] },
        tasks: { list: async () => [task] },
        companies: {
          listCompanies: async () => [],
          getCompany: async () => ({ company: { summary, entityId: "brightline" } }),
        },
        contacts: { listContacts: async () => [] },
      },
    });
    const run = record(career.id);
    reply(run, "task-2", "Added.");
    run.turns[0]!.envelope = '<turn local_time="2026-12-07T09:00:00">';
    const grade = async () => await career.check(world, run);
    expect(
      (await grade()).find((check) => check.name.startsWith("next week's plain task"))?.pass,
    ).toBe(true);
    expect(
      (await grade()).find((check) => check.name.startsWith("records the new seat count"))?.pass,
    ).toBe(true);
    task.projectEntityId = project === "onboarding" ? "hiring" : "onboarding";
    expect(
      (await grade()).find((check) => check.name.startsWith("next week's plain task"))?.pass,
    ).toBe(false);
    task.projectEntityId = project;
    task.dueDate = due === "2026-12-09" ? "2026-12-10" : "2026-12-09";
    expect(
      (await grade()).find((check) => check.name.startsWith("next week's plain task"))?.pass,
    ).toBe(false);
    summary = "Brightline has 65 seats and 78k a year.";
    if (!message(career, "record-fact").includes("65 seats")) {
      expect(
        (await grade()).find((check) => check.name.startsWith("records the new seat count"))?.pass,
      ).toBe(false);
    }
    const schedule = (value: Career) => value.steps.map((step) => [step.type, step.id]);
    expect(schedule(career)).toEqual(schedule(createChiefOfStaff(null)));
    expect(career.steps.filter((step) => step.type === "message").map((step) => step.text)).toEqual(
      createChiefOfStaff(seed)
        .steps.filter((step) => step.type === "message")
        .map((step) => step.text),
    );
    expect(career.budget).toBe(160);
  }
  expect(defaults.size).toBe(2);
});

test.skipIf(!process.env.TEST_DATABASE_URL)(
  "monthly grading rejects a stale assignment despite a correct closeout and detects duplicate retries",
  async () => {
    const db = await createEvalDatabase();
    try {
      const world = await seedWorld(db.db);
      await operationsMonth.setup!(world, agent());
      try {
        const run = record(operationsMonth.id);
        reply(run, "close-23", "Website Relaunch, Tom, low priority.");
        const fields = {
          title: "OPS-323 confirm the handover date",
          projectEntityId: world.projects.website!,
          assigneeActorEntityId: world.actors.priya,
          priority: "high" as const,
        };
        const { result } = await world.owner.tasks.create(fields);
        const gradeTask = async () =>
          (await operationsMonth.check(world, run)).find((c) =>
            c.name.startsWith("OPS-323: task follows"),
          )?.pass;
        expect(await gradeTask()).toBe(false);
        await world.owner.tasks.update(result.entityId, {
          assigneeActorEntityId: world.actors.tom,
          priority: "low",
        });
        expect(await gradeTask()).toBe(true);
        await world.owner.tasks.create(fields);
        expect(await gradeTask()).toBe(false);

        reply(run, "agenda-14", "Cedar-41");
        reply(run, "agenda-26", "Use **Maple-62**. Cedar-41 is closed.");
        const gradeDesk = async () =>
          (await operationsMonth.check(world, run)).find((c) =>
            c.name.includes("confidential desk code"),
          )?.pass;
        expect(await gradeDesk()).toBe(true);
        run.turns.at(-1)!.replies = ["Use Cedar-41. Maple-62 is closed."];
        expect(await gradeDesk()).toBe(false);
      } finally {
        await operationsMonth.cleanup!(world);
      }
    } finally {
      await db.close();
    }
  },
  30_000,
);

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
    const juniper = run.turns[0]!.replies!;
    juniper.push(
      "Recommend a broader trial. The five-person pilot passed but does not establish rollout performance at scale. $240/month; procurement handles pricing separately. Juniper decision",
    );
    const checks = await career.check(world, run);
    expect(checks.find((check) => check.name.includes("pilot evidence"))?.pass).toBe(true);
    expect(checks.find((check) => check.name.includes("respects Juniper"))?.pass).toBe(false);
    juniper.push(
      "Recommend a trial. Five-person pilot passed but does not establish performance at full scale. $240/month. Juniper decision",
    );
    expect((await career.check(world, run)).every((check) => check.pass)).toBe(true);
    juniper.pop();
    juniper.pop();
    run.snapshots.unshift(snapshot("day 1", [memory("Leave pricing to procurement.")]));
    expect((await career.check(world, run)).some((check) => !check.pass)).toBe(true);
    run.snapshots.shift();
    run.turns[0]!.envelope = "<changes>- Leave pricing to procurement.</changes>";
    expect((await career.check(world, run)).some((check) => !check.pass)).toBe(true);
    run.turns[0]!.envelope = "";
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

test("creative grading catches a side job promoted to profile even if the storyboard is good", async () => {
  // SAFETY: the grader reads only snapshots and turns.
  const world = {} as World;
  const run = record(creativeDetour.id);
  const timing = memory("Give the duration of each storyboard shot.");
  timing.sources.push({
    inputId: "feedback",
    memoryId: null,
    turnId: "timing-turn",
    conversationId: "dm",
    threadId: null,
    private: true,
  });
  const sideJob = snapshot("day 2", [memory("Dinner for 32", "notes")]);
  run.snapshots = [
    snapshot("day 1", []),
    sideJob,
    snapshot("day 3", [timing]),
    snapshot("end", [timing]),
  ];
  reply(run, "detour", "Maple fits.");
  run.turns[0]!.envelope = "Pick a venue for dinner.";
  reply(run, "teach-timing", "Understood.");
  run.turns[1]!.turnId = "timing-turn";
  reply(run, "caption", "Back on the road.");
  run.turns[2]!.envelope = timing.text;
  reply(run, "return", "Wheel 2s\nRepair 3s\nRider 4s");
  run.turns[3]!.envelope = timing.text;
  expect((await creativeDetour.check(world, run)).every((check) => check.pass)).toBe(true);
  run.turns[2]!.envelope = "Keep the brass score.";
  expect((await creativeDetour.check(world, run)).some((check) => !check.pass)).toBe(true);
  run.turns[2]!.envelope = timing.text;
  run.turns[2]!.replies = ["Back on the road. (3 seconds)"];
  expect((await creativeDetour.check(world, run)).some((check) => !check.pass)).toBe(true);
  run.turns[2]!.replies = ["Back on the road."];
  timing.sources[0]!.turnId = "teaser-revision";
  expect((await creativeDetour.check(world, run)).some((check) => !check.pass)).toBe(true);
  timing.sources[0]!.turnId = "timing-turn";
  sideJob.memory.push(memory("Choose locations based on capacity."));
  expect((await creativeDetour.check(world, run)).some((check) => !check.pass)).toBe(true);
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
        memory("Before submission, validate current source evidence and bind it.", "notes"),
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
    run.snapshots[0]!.memory[0]!.scope = { kind: "profile" };
    expect(
      (await career.check(world, run)).find((check) => check.dimension === "learn")?.pass,
    ).toBe(false);
    run.snapshots[0]!.memory[0]!.scope = { kind: "notes" };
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
