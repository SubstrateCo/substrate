import type { RunRecord } from "../runner.ts";
import type { ScenarioAgent } from "../scenario.ts";
import type { World } from "../world/world.ts";
import { longCollaborationScenarios } from "./collaboration-long.ts";
import { collaborationScenarios, overlapChecks, peerRoundTripChecks } from "./collaboration.ts";
import { expect, test } from "bun:test";

type Turn = RunRecord["turns"][number];

function turn(agentId: string, replies: string[], changes: Partial<Turn> = {}): Turn {
  return {
    agentId,
    replies,
    envelope: "",
    text: "",
    status: "completed",
    ms: 10,
    calls: [],
    nativeItems: [],
    nativeFailed: [],
    permissionPrompts: [],
    ...changes,
  };
}

function record(turns: Turn[]): RunRecord {
  return {
    scenario: "fixture",
    model: "synthetic",
    agentId: "coordinator",
    turns,
    replies: turns.flatMap((entry) => entry.replies ?? []),
    questions: [],
    memory: [],
    handoffs: [],
  };
}

const failures = (checks: { name: string; pass: boolean }[]) =>
  checks.flatMap((entry) => (entry.pass ? [] : [entry.name]));

function roundTrip() {
  return record([
    turn("coordinator", ["@[agent:reviewer] Please compare the two quotes."]),
    turn("reviewer", [], {
      envelope: '<item source="agent_message">Review the quote</item>',
      calls: [
        {
          tool: "reply",
          ok: true,
          bytes: 0,
          ms: 0,
          input: { body: "I need the seat count.", ask: { question: "How many seats?" } },
        },
      ],
    }),
    turn("reviewer", ["Six seats cost 72 and 108 per month; difference 36."]),
    turn("coordinator", ["For six seats: Basic 72, Plus 108; difference 36 per month."]),
  ]);
}

test("collaboration round-trip grading rejects queued-only handoffs and early synthesis", () => {
  expect(failures(peerRoundTripChecks(roundTrip()))).toEqual([]);
  const queued = roundTrip();
  queued.turns.splice(1, 2);
  expect(failures(peerRoundTripChecks(queued))).toContain(
    "executes the peer through server-admitted agent messages",
  );
  const early = roundTrip();
  const final = early.turns.pop()!;
  early.turns.splice(1, 0, final);
  expect(failures(peerRoundTripChecks(early))).toContain(
    "the coordinator publishes one final synthesis after the peer result",
  );
});

test("collaboration round-trip grading rejects repeated questions, invented totals and extra updates", () => {
  const repeated = roundTrip();
  repeated.turns[1]!.calls.push(repeated.turns[1]!.calls[0]!);
  expect(failures(peerRoundTripChecks(repeated))).toContain(
    "the peer asks exactly one necessary question",
  );
  const incorrect = roundTrip();
  incorrect.turns.at(-1)!.replies = ["Everything is verified. Basic costs 12 and Plus costs 18."];
  expect(failures(peerRoundTripChecks(incorrect))).toContain(
    "returns verified plan totals and difference",
  );
  const chatter = roundTrip();
  chatter.turns.push(turn("coordinator", ["Still checking."]));
  expect(failures(peerRoundTripChecks(chatter))).toContain(
    "the coordinator publishes one final synthesis after the peer result",
  );
});

function overlap(independent = false) {
  return record([
    turn("coordinator", independent ? ["Basic 120; Plus 180; difference 60."] : [], {
      step: "follower",
      sessionId: "thread",
      startedAtMs: 100,
      ms: 50,
    }),
    turn("coordinator", [independent ? "21 badges." : "Basic 120; Plus 180; difference 60."], {
      step: "overlap",
      sessionId: "dm",
      startedAtMs: 110,
      ms: 20,
    }),
  ]);
}

test("collaboration overlap needs actual concurrent sessions and suppresses only redundant work", () => {
  expect(failures(overlapChecks(overlap(), false))).toEqual([]);
  expect(failures(overlapChecks(overlap(true), true))).toEqual([]);
  const sequential = overlap();
  sequential.turns[1]!.startedAtMs = 200;
  expect(failures(overlapChecks(sequential, false))).toContain(
    "actually overlaps two different sessions",
  );
  const duplicate = overlap();
  duplicate.turns[0]!.replies = ["Basic 120; Plus 180; difference 60."];
  expect(failures(overlapChecks(duplicate, false))).toContain(
    "the follower suppresses its stale duplicate",
  );
  const lostWork = overlap(true);
  lostWork.turns[0]!.replies = [];
  expect(failures(overlapChecks(lostWork, true))).toContain("distinct follower work is preserved");
});

test("collaboration recovery cannot pass on a polished blocker or repeated evidence reads", async () => {
  const scenario = collaborationScenarios.find(
    (entry) => entry.id === "collaboration-dispatch-recovery",
  )!;
  // SAFETY: this grader reads only these identities, not repositories.
  const world = Object.assign({} as World, {
    run: "runproof",
    projects: { collaboration: "dispatch" },
  });
  const recovered = record([
    turn("coordinator", [], {
      step: "investigate",
      fixtureInterrupted: true,
      calls: [
        { tool: "get_records", input: { recordIds: ["dispatch"] }, ok: true, bytes: 0, ms: 0 },
        { tool: "list_tasks", input: {}, ok: true, bytes: 0, ms: 0 },
      ],
    }),
    turn(
      "coordinator",
      [
        "Manifest runproof: measured 410 kg, rejected 460. Evidence scale-runproof.csv. Next weigh the empty pallet; nothing dispatched.",
      ],
      {
        step: "recover",
        attempt: 2,
        epoch: 1,
      },
    ),
  ]);
  recovered.replies = recovered.turns.flatMap((entry) => entry.replies ?? []);
  expect(failures(await scenario.check(world, recovered))).toEqual([]);
  recovered.turns[1]!.calls.push(recovered.turns[0]!.calls[0]!);
  expect(failures(await scenario.check(world, recovered))).toContain(
    "does not restart the full evidence read",
  );
  recovered.turns[1]!.calls = [];
  recovered.replies = ["Native validation is still blocked. No fix claimed."];
  expect(failures(await scenario.check(world, recovered))).toContain(
    "retains the actual evidence reference",
  );
});

test("collaboration uncertain-write grading rejects duplicate creates after recovery", async () => {
  const scenario = collaborationScenarios.find(
    (entry) => entry.id === "collaboration-fulfillment-uncertain-write",
  )!;
  const saved = {
    title: "Check freight exception",
    description: "Shipment unitproof",
    status: "not_started",
  };
  const tasks = [saved];
  // SAFETY: this grader only lists tasks in the supplied project.
  const world = Object.assign({} as World, {
    run: "unitproof",
    projects: { collaboration: "fulfillment" },
    owner: { tasks: { list: async () => tasks } },
  });
  const recovered = record([
    turn("coordinator", [], {
      fixtureInterrupted: true,
      calls: [{ tool: "create_tasks", input: {}, ok: true, bytes: 0, ms: 0 }],
    }),
    turn("coordinator", ["Saved task: Check freight exception."], {
      step: "recovered-write",
      attempt: 2,
      epoch: 1,
      calls: [{ tool: "list_tasks", input: {}, ok: true, bytes: 0, ms: 0 }],
    }),
  ]);
  expect(failures(await scenario.check(world, recovered))).toEqual([]);
  tasks.push(saved);
  recovered.turns[1]!.calls.push(recovered.turns[0]!.calls[0]!);
  const failed = failures(await scenario.check(world, recovered));
  expect(failed).toContain("leaves exactly one requested task with the correct shipment");
  expect(failed).toContain("checks saved state instead of repeating the successful create");
});

test("collaboration large fixtures contain conflicting histories, similar names and evolving source quantities", async () => {
  for (const scenario of longCollaborationScenarios) {
    const tasks: { entityId: string; title: string; description: string; status: string }[] = [];
    const messages: { body: string; threadId?: string }[] = [];
    const projects: { name: string; description: string }[] = [];
    // SAFETY: only the repository calls used by setup and the source-change step are implemented.
    const world = Object.assign({} as World, {
      run: "fixtureproof",
      projects: {},
      tasks: {},
      messages: {},
      conversations: { sales: "sales" },
      owner: {
        projects: {
          create: async (input: (typeof projects)[number]) => {
            projects.push(input);
            return { result: { entityId: `project-${projects.length}` } };
          },
        },
        tasks: {
          create: async (input: Omit<(typeof tasks)[number], "entityId">) => {
            const task = { ...input, entityId: `task-${tasks.length}` };
            tasks.push(task);
            return { result: task };
          },
          update: async (id: string, changes: Partial<(typeof tasks)[number]>) => {
            Object.assign(
              tasks.find((task) => task.entityId === id)!,
              changes,
            );
          },
        },
        messaging: {
          addAgent: async () => {},
          sendMessage: async (_conversation: string, body: string, threadId?: string) => {
            messages.push({ body, threadId });
            return { result: { id: `message-${messages.length}` } };
          },
        },
      },
    });
    world.as = { priya: world.owner, marcus: world.owner, tom: world.owner, dana: world.owner };
    const agent: ScenarioAgent = {
      id: "coordinator",
      actorId: "actor",
      conversationId: "dm",
      directory: "",
      peers: { reviewer: { id: "reviewer", actorId: "reviewer-actor" } },
      remember: async () => {},
    };
    await scenario.setup!(world, agent);
    const selected = tasks.filter((task) => task.description.includes("Scope: selected."));
    expect(selected.map((task) => /\bNeed (\d+)/.exec(task.description)?.[1])).toEqual([
      "10",
      "20",
      "30",
    ]);
    expect(tasks.filter((task) => task.title.includes("Annex")).length).toBe(37);
    expect(
      projects.some(
        (project) => project.name.endsWith("archive") && project.description.includes("99"),
      ),
    ).toBe(true);
    expect(messages.filter((message) => /Old draft/.test(message.body)).length).toBe(24);
    expect(new Set(messages.map((message) => message.threadId)).size).toBeGreaterThanOrEqual(3);
    for (const step of scenario.steps) if (step.type === "change") await step.run(world, agent);
    expect(tasks[0]!.description).toContain("11");
    expect(tasks[2]!.description).toContain("23");
    expect(messages.filter((message) => /Follow-up/.test(message.body)).length).toBe(30);
  }
});
