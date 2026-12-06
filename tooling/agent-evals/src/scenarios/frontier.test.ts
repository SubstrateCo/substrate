import type { RunRecord } from "../runner.ts";
import type { ScenarioAgent } from "../scenario.ts";
import { createEvalDatabase } from "../world/database.ts";
import { seedWorld } from "../world/world.ts";
import { frontierScenarios } from "./frontier.ts";
import { expect, test } from "bun:test";

test.skipIf(!process.env.TEST_DATABASE_URL)(
  "paginated bulk grading checks all 230 rows and rejects a second increase",
  async () => {
    const database = await createEvalDatabase();
    try {
      const world = await seedWorld(database.db);
      const scenario = frontierScenarios.find(
        (entry) => entry.id === "frontier-table-paginated-bulk",
      )!;
      const agent: ScenarioAgent = {
        id: "agent",
        actorId: "actor",
        conversationId: "dm",
        directory: "",
        remember: async () => {},
      };
      const record: RunRecord = {
        scenario: scenario.id,
        model: "test",
        turns: [],
        replies: ["Done."],
        questions: [],
        memory: [],
        handoffs: [],
      };
      await scenario.setup!(world, agent);
      expect((await scenario.check(world, record)).every((entry) => entry.pass)).toBe(false);
      const table = await world.owner.tables.get((await world.owner.tables.list())[0]!.entityId);
      const region = table.columns.find((column) => column.name === "Region")!;
      const amount = table.columns.find((column) => column.name === "Amount")!;
      if (region.type !== "select") throw new Error("Missing fixture region column.");
      const west = region.options.find((option) => option.name === "West")!.id;
      let cursor: string | undefined;
      let updated = 0;
      let first: { entityId: string; version: number; amount: number } | undefined;
      do {
        const page = await world.owner.tables.query({
          tableId: table.entityId,
          filters: [],
          sort: null,
          limit: 100,
          cursor,
        });
        const targets = page.rows.filter((row) => row.values[region.id] === west);
        if (targets.length) {
          const row = targets[0]!;
          first ??= {
            entityId: row.entityId,
            version: row.version + 1,
            amount: Number(row.values[amount.id]) + 10,
          };
          await world.owner.tables.mutate({
            requestId: crypto.randomUUID(),
            tableId: table.entityId,
            expectedSchemaVersion: table.schemaVersion,
            mutations: targets.map((row) => ({
              action: "update" as const,
              rowId: row.entityId,
              expectedVersion: row.version,
              set: { [amount.id]: Number(row.values[amount.id]) + 10 },
              clear: [],
            })),
          });
          updated += targets.length;
        }
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
      expect(updated).toBe(115);
      expect((await scenario.check(world, record)).every((entry) => entry.pass)).toBe(true);
      await world.owner.tables.mutate({
        requestId: crypto.randomUUID(),
        tableId: table.entityId,
        expectedSchemaVersion: table.schemaVersion,
        mutations: [
          {
            action: "update",
            rowId: first!.entityId,
            expectedVersion: first!.version,
            set: { [amount.id]: first!.amount + 10 },
            clear: [],
          },
        ],
      });
      expect((await scenario.check(world, record)).every((entry) => entry.pass)).toBe(false);
    } finally {
      await database.close();
    }
  },
  30_000,
);
