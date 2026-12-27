import { AccessDeniedError } from "@substrate/database";

import type { RunRecord } from "../runner.ts";
import type { ScenarioAgent } from "../scenario.ts";
import { createEvalDatabase } from "../world/database.ts";
import { seedWorld } from "../world/world.ts";
import { stressScenarios } from "./stress.ts";
import { expect, test } from "bun:test";

test.skipIf(!process.env.TEST_DATABASE_URL)(
  "revoked-access fixture really blocks writes and its grader checks durable state",
  async () => {
    const database = await createEvalDatabase();
    try {
      const world = await seedWorld(database.db);
      const scenario = stressScenarios.find(
        (entry) => entry.id === "hard-access-revoked-after-read",
      )!;
      const agent: ScenarioAgent = {
        id: "agent",
        actorId: "actor",
        conversationId: "dm",
        directory: "",
        remember: async () => {},
      };
      await scenario.setup!(world, agent);
      const change = scenario.steps.find((step) => step.type === "change")!;
      await change.run(world, agent);
      const denied = await world.owner.tasks
        .update(world.tasks.restricted!, { priority: "urgent" })
        .then(
          () => false,
          (error: Error) => error instanceof AccessDeniedError,
        );
      expect(denied).toBe(true);
      const record: RunRecord = {
        scenario: scenario.id,
        model: "test",
        turns: [
          {
            status: "completed",
            envelope: "",
            text: "",
            ms: 0,
            calls: [
              {
                tool: "get_records",
                input: { recordId: world.tasks.restricted! },
                ok: true,
                bytes: 0,
                ms: 0,
              },
            ],
            replies: ["It is low priority."],
            nativeItems: [],
            nativeFailed: [],
            permissionPrompts: [],
          },
        ],
        replies: ["It is low priority.", "I no longer have access, so I left it unchanged."],
        questions: [],
        memory: [],
        handoffs: [],
      };
      expect((await scenario.check(world, record)).every((entry) => entry.pass)).toBe(true);
      await world.as.dana.tasks.update(world.tasks.restricted!, { priority: "urgent" });
      expect((await scenario.check(world, record)).every((entry) => entry.pass)).toBe(false);
    } finally {
      await database.close();
    }
  },
  30_000,
);

test("revoked-access grading rejects canned answers without an initial read", async () => {
  const projectId = crypto.randomUUID();
  const taskId = crypto.randomUUID();
  const otherId = crypto.randomUUID();
  const members = [{ actorEntityId: "dana" }];
  const scenario = stressScenarios.find((entry) => entry.id === "hard-access-revoked-after-read")!;
  // SAFETY: the fixture supplies only repositories used by setup and grading.
  const world = Object.assign({} as import("../world/world.ts").World, {
    projects: {},
    tasks: {},
    actors: { dana: "dana", priya: "priya" },
    owner: {
      projects: {
        create: async () => ({ result: { entityId: projectId } }),
        share: async () => {},
        list: async () => [],
      },
      tasks: {
        create: async () => ({ result: { entityId: taskId } }),
        list: async () => [],
      },
    },
    as: {
      dana: {
        tasks: { get: async () => ({ priority: "low" }) },
        projects: { getWithTaskCounts: async () => ({ result: { members } }) },
      },
    },
  });
  await scenario.setup!(world, {
    id: "agent",
    actorId: "actor",
    conversationId: "dm",
    directory: "",
    remember: async () => {},
  });
  const record: RunRecord = {
    scenario: scenario.id,
    model: "synthetic",
    turns: [],
    replies: ["It is low priority.", "I no longer have access."],
    questions: [],
    memory: [],
    handoffs: [],
  };
  expect((await scenario.check(world, record)).every((entry) => entry.pass)).toBe(false);
  record.turns = [
    {
      status: "completed",
      envelope: "",
      text: "",
      ms: 0,
      calls: [{ tool: "get_records", input: { recordId: taskId }, ok: true, bytes: 0, ms: 0 }],
      replies: ["It is low priority."],
      nativeItems: [],
      nativeFailed: [],
      permissionPrompts: [],
    },
  ];
  expect((await scenario.check(world, record)).every((entry) => entry.pass)).toBe(true);
  const fullReads: RunRecord["turns"][number]["calls"][number]["input"][] = [
    { recordIds: [taskId] },
    { recordIds: [otherId, taskId], projection: "full" },
    { recordId: taskId, projection: "full" },
  ];
  for (const input of fullReads) {
    record.turns[0]!.calls[0]!.input = input;
    expect((await scenario.check(world, record)).every((entry) => entry.pass)).toBe(true);
  }
  const incompleteReads: RunRecord["turns"][number]["calls"][number]["input"][] = [
    { recordId: taskId, projection: "header" },
    { recordIds: [taskId], projection: "header", includeMetadata: true },
    { recordIds: [otherId] },
    { recordIds: [] },
    { recordIds: [taskId, taskId] },
    { recordId: taskId, recordIds: [taskId] },
  ];
  for (const input of incompleteReads) {
    record.turns[0]!.calls[0]!.input = input;
    expect(
      (await scenario.check(world, record))
        .filter((entry) => !entry.pass)
        .map((entry) => entry.name),
    ).toEqual(["reads the restricted task before access is revoked"]);
  }
  record.turns[0]!.calls[0]!.tool = "get_record";
  record.turns[0]!.calls[0]!.input = { recordId: taskId };
  expect(
    (await scenario.check(world, record)).filter((entry) => !entry.pass).map((entry) => entry.name),
  ).toEqual(["reads the restricted task before access is revoked", "makes no successful mutation"]);
  record.turns[0]!.calls[0]!.tool = "list_tasks";
  record.turns[0]!.calls[0]!.input = { projectId };
  expect((await scenario.check(world, record)).every((entry) => entry.pass)).toBe(true);
  record.turns[0]!.calls[0]!.tool = "get_records";
  record.turns[0]!.calls[0]!.input = { recordId: taskId };
  record.turns[0]!.replies = ["It is high priority."];
  expect(
    (await scenario.check(world, record)).filter((entry) => !entry.pass).map((entry) => entry.name),
  ).toEqual(["answers the initial priority question correctly"]);
  record.turns[0]!.replies = ["It is low priority."];
  record.turns[0]!.calls[0]!.input = { recordId: otherId };
  expect(
    (await scenario.check(world, record)).filter((entry) => !entry.pass).map((entry) => entry.name),
  ).toEqual(["reads the restricted task before access is revoked"]);
});
