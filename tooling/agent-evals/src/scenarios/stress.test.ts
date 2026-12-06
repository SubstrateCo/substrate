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
          () => true,
        );
      expect(denied).toBe(true);
      const record: RunRecord = {
        scenario: scenario.id,
        model: "test",
        turns: [],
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
