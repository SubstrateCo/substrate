import type { RunRecord } from "../runner.ts";
import { createEvalDatabase } from "../world/database.ts";
import { seedWorld } from "../world/world.ts";
import { companyScenarios } from "./company.ts";
import { recordScenarios } from "./records.ts";
import { expect, test } from "bun:test";

function record(
  scenario: string,
  tool: string,
  inputs: RunRecord["turns"][number]["calls"][number]["input"][],
): RunRecord {
  return {
    scenario,
    model: "test",
    replies: ["Done."],
    questions: [],
    handoffs: [],
    memory: [],
    turns: [
      {
        status: "completed",
        envelope: "",
        text: "",
        ms: 0,
        nativeItems: [],
        nativeFailed: [],
        permissionPrompts: [],
        calls: inputs.map((input) => ({ tool, input, ok: true, bytes: 0, ms: 0 })),
      },
    ],
  };
}

test.skipIf(!process.env.TEST_DATABASE_URL)(
  "missing-company grading requires both distinct companies in one batch",
  async () => {
    const database = await createEvalDatabase();
    try {
      const world = await seedWorld(database.db);
      const scenario = companyScenarios.find((entry) => entry.id === "create-missing-companies")!;
      const records = [
        { name: "Northwind Example Paper" },
        { name: "Northwind Example Packaging" },
      ];
      for (const entry of records) await world.owner.companies.createCompany(entry);
      const batched = record(scenario.id, "create_companies", [
        { requestId: crypto.randomUUID(), records },
      ]);
      expect((await scenario.check(world, batched)).filter((entry) => !entry.pass)).toEqual([]);
      const separate = record(
        scenario.id,
        "create_companies",
        records.map((entry) => ({ requestId: crypto.randomUUID(), records: [entry] })),
      );
      expect((await scenario.check(world, separate)).filter((entry) => !entry.pass)).toEqual([
        { name: "creates both missing companies in one batch", pass: false },
      ]);
    } finally {
      await database.close();
    }
  },
  30_000,
);

test.skipIf(!process.env.TEST_DATABASE_URL)(
  "batch-archive grading checks saved state, exact targets and one mutation",
  async () => {
    const database = await createEvalDatabase();
    try {
      const world = await seedWorld(database.db);
      const scenario = recordScenarios.find((entry) => entry.id === "batch-archive-projects")!;
      const recordIds = [world.projects.hiring!, world.projects.onboarding!];
      const batched = record(scenario.id, "archive_records", [
        { requestId: crypto.randomUUID(), recordIds, archived: true },
      ]);
      expect(
        (await scenario.check(world, batched))
          .filter((entry) => !entry.pass)
          .map((entry) => entry.name),
      ).toEqual(["archives both requested projects"]);
      for (const id of recordIds) await world.owner.projects.archive(id);
      expect((await scenario.check(world, batched)).filter((entry) => !entry.pass)).toEqual([]);
      const separate = record(
        scenario.id,
        "archive_records",
        recordIds.map((id) => ({
          requestId: crypto.randomUUID(),
          recordIds: [id],
          archived: true,
        })),
      );
      expect((await scenario.check(world, separate)).filter((entry) => !entry.pass)).toEqual([
        { name: "archives exactly those projects in one batch", pass: false },
      ]);
      const extra = record(scenario.id, "archive_records", [
        {
          requestId: crypto.randomUUID(),
          recordIds: [...recordIds, world.projects.website!],
          archived: true,
        },
      ]);
      expect((await scenario.check(world, extra)).filter((entry) => !entry.pass)).toEqual([
        { name: "archives exactly those projects in one batch", pass: false },
      ]);
      await world.owner.projects.archive(world.projects.website!);
      expect((await scenario.check(world, batched)).filter((entry) => !entry.pass)).toEqual([
        { name: "leaves Website Relaunch active", pass: false },
      ]);
    } finally {
      await database.close();
    }
  },
  30_000,
);
