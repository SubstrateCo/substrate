import type { RunRecord } from "../runner.ts";
import type { Scenario, ScenarioAgent } from "../scenario.ts";
import { scenarios } from "../scenarios.ts";
import { createEvalDatabase } from "../world/database.ts";
import { seedWorld } from "../world/world.ts";
import { batchScenarios } from "./batch-operations.ts";
import { companyScenarios } from "./company.ts";
import { recordScenarios } from "./records.ts";
import { tableScenarios } from "./tables.ts";
import { expect, test } from "bun:test";

function record(scenario: string, tool: string, inputs: readonly object[]): RunRecord {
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
        calls: inputs.map((input) => ({
          tool,
          input: JSON.parse(JSON.stringify(input)),
          ok: true,
          bytes: 0,
          ms: 0,
        })),
      },
    ],
  };
}

const agent: ScenarioAgent = {
  id: crypto.randomUUID(),
  actorId: crypto.randomUUID(),
  conversationId: crypto.randomUUID(),
  directory: "",
  async remember() {},
};

function failed(checks: Awaited<ReturnType<Scenario["check"]>>) {
  return checks.filter((entry) => !entry.pass).map((entry) => entry.name);
}

test.skipIf(!process.env.TEST_DATABASE_URL)(
  "project setup grading requires persisted tasks and one correctly scoped task batch",
  async () => {
    const database = await createEvalDatabase();
    try {
      const world = await seedWorld(database.db);
      const scenario = scenarios.find((entry) => entry.id === "project-setup")!;
      const { result: project } = await world.owner.projects.create({ name: "Spring Expo" });
      await world.owner.projects.share(project.entityId, world.actors.dana, "edit");
      const records = [
        {
          projectId: project.entityId,
          title: "Book the booth",
          priority: "urgent",
          assigneeActorId: world.actors.priya,
        },
        { projectId: project.entityId, title: "Order banners" },
        { projectId: project.entityId, title: "Sort out travel and hotels" },
      ];
      const projectCall = record(scenario.id, "create_projects", [
        {
          requestId: crypto.randomUUID(),
          records: [{ name: "Spring Expo" }],
        },
      ]).turns[0]!.calls[0]!;
      const batched = record(scenario.id, "create_tasks", [
        {
          requestId: crypto.randomUUID(),
          records,
        },
      ]);
      batched.turns[0]!.calls.unshift(projectCall);
      expect(failed(await scenario.check(world, batched))).toContain("adds the three tasks");
      for (const entry of records)
        await world.owner.tasks.create({
          projectEntityId: entry.projectId,
          title: entry.title,
          priority: entry.priority === "urgent" ? "urgent" : "none",
          assigneeActorEntityId: entry.priority === "urgent" ? world.actors.priya : null,
        });
      expect(failed(await scenario.check(world, batched))).toEqual([
        "shares only the requested project grant",
      ]);
      const grant = record(scenario.id, "share_records", [
        {
          requestId: crypto.randomUUID(),
          updates: [{ recordId: project.entityId, actorId: world.actors.dana, level: "edit" }],
        },
      ]).turns[0]!;
      batched.turns.push(grant);
      expect(failed(await scenario.check(world, batched))).toEqual([]);
      const split = record(
        scenario.id,
        "create_tasks",
        records.map((entry) => ({
          requestId: crypto.randomUUID(),
          records: [entry],
        })),
      );
      split.turns[0]!.calls.unshift(projectCall);
      split.turns.push(grant);
      expect(failed(await scenario.check(world, split))).toContain(
        "creates all three requested tasks in one batch in Spring Expo",
      );
      const wrongProject = record(scenario.id, "create_tasks", [
        {
          requestId: crypto.randomUUID(),
          records: records.map((entry) => ({ ...entry, projectId: world.projects.website! })),
        },
      ]);
      wrongProject.turns[0]!.calls.unshift(projectCall);
      wrongProject.turns.push(grant);
      expect(failed(await scenario.check(world, wrongProject))).toContain(
        "creates all three requested tasks in one batch in Spring Expo",
      );
    } finally {
      await database.close();
    }
  },
  30_000,
);

test.skipIf(!process.env.TEST_DATABASE_URL)(
  "project creation grading rejects no-op, split, duplicate and extra batches",
  async () => {
    const database = await createEvalDatabase();
    try {
      const world = await seedWorld(database.db);
      const scenario = batchScenarios.find((entry) => entry.id === "batch-create-projects")!;
      await scenario.setup!(world, agent);
      const records = [
        { name: "Autumn Expo", description: "October trade show" },
        { name: "Winter Expo", description: "January trade show" },
      ];
      const batched = record(scenario.id, "create_projects", [
        { requestId: crypto.randomUUID(), records },
      ]);
      expect(failed(await scenario.check(world, batched))).toContain(
        "persists exactly the two requested projects",
      );
      for (const entry of records) await world.owner.projects.create(entry);
      expect(failed(await scenario.check(world, batched))).toEqual([]);
      for (const inputs of [
        records.map((entry) => ({ requestId: crypto.randomUUID(), records: [entry] })),
        [{ requestId: crypto.randomUUID(), records: [records[0]!, records[0]!] }],
        [{ requestId: crypto.randomUUID(), records: [...records, { name: "Extra expo" }] }],
      ]) {
        expect(
          failed(await scenario.check(world, record(scenario.id, "create_projects", inputs))),
        ).toContain("creates both projects in one exact batch");
      }
      await world.owner.tasks.create({
        projectEntityId: world.projects.website!,
        title: "Unrequested work",
      });
      expect(failed(await scenario.check(world, batched))).toContain(
        "preserves existing tasks and labels",
      );
    } finally {
      await database.close();
    }
  },
  30_000,
);

test.skipIf(!process.env.TEST_DATABASE_URL)(
  "project update grading rejects no-op, split calls, wrong targets and omitted-field damage",
  async () => {
    const database = await createEvalDatabase();
    try {
      const world = await seedWorld(database.db);
      const scenario = batchScenarios.find((entry) => entry.id === "batch-update-projects")!;
      await scenario.setup!(world, agent);
      const updates = [
        { recordId: world.projects.hiring!, changes: { name: "Recruiting" } },
        {
          recordId: world.projects.onboarding!,
          changes: { description: "Customer launch checklist" },
        },
      ];
      const batched = record(scenario.id, "update_projects", [
        {
          requestId: crypto.randomUUID(),
          updates,
        },
      ]);
      expect(failed(await scenario.check(world, batched))).toContain(
        "persists both project edits without changing omitted fields",
      );
      await world.owner.projects.update(world.projects.hiring!, { name: "Recruiting" });
      await world.owner.projects.update(world.projects.onboarding!, {
        description: "Customer launch checklist",
      });
      expect(failed(await scenario.check(world, batched))).toEqual([]);
      expect(
        failed(
          await scenario.check(
            world,
            record(
              scenario.id,
              "update_projects",
              updates.map((entry) => ({ requestId: crypto.randomUUID(), updates: [entry] })),
            ),
          ),
        ),
      ).toContain("updates exactly both projects in one batch");
      expect(
        failed(
          await scenario.check(
            world,
            record(scenario.id, "update_projects", [
              {
                requestId: crypto.randomUUID(),
                updates: [
                  updates[0]!,
                  {
                    recordId: world.projects.website!,
                    changes: { description: "Customer launch checklist" },
                  },
                ],
              },
            ]),
          ),
        ),
      ).toContain("updates exactly both projects in one batch");
      await world.owner.projects.update(world.projects.hiring!, {
        description: "Lost description",
      });
      expect(failed(await scenario.check(world, batched))).toContain(
        "persists both project edits without changing omitted fields",
      );
    } finally {
      await database.close();
    }
  },
  30_000,
);

test.skipIf(!process.env.TEST_DATABASE_URL)(
  "contact update grading requires saved notes, one exact batch and preserved identities",
  async () => {
    const database = await createEvalDatabase();
    try {
      const world = await seedWorld(database.db);
      const scenario = batchScenarios.find((entry) => entry.id === "batch-update-contacts")!;
      await scenario.setup!(world, agent);
      const updates = [
        { recordId: world.contacts.elena!, changes: { notes: "Expo sponsor" } },
        { recordId: world.contacts.sam!, changes: { notes: "Pilot sponsor" } },
      ];
      const batched = record(scenario.id, "update_contacts", [
        {
          requestId: crypto.randomUUID(),
          updates,
        },
      ]);
      expect(failed(await scenario.check(world, batched))).toContain("persists both contact notes");
      for (const entry of updates)
        await world.owner.contacts.updateContact(entry.recordId, entry.changes);
      expect(failed(await scenario.check(world, batched))).toEqual([]);
      expect(
        failed(
          await scenario.check(
            world,
            record(
              scenario.id,
              "update_contacts",
              updates.map((entry) => ({ requestId: crypto.randomUUID(), updates: [entry] })),
            ),
          ),
        ),
      ).toContain("updates exactly both contacts in one batch");
      expect(
        failed(
          await scenario.check(
            world,
            record(scenario.id, "update_contacts", [
              {
                requestId: crypto.randomUUID(),
                updates: [
                  updates[0]!,
                  {
                    recordId: world.contacts.elaine!,
                    changes: { notes: "Pilot sponsor" },
                  },
                ],
              },
            ]),
          ),
        ),
      ).toContain("updates exactly both contacts in one batch");
      await world.owner.contacts.updateContact(world.contacts.elena!, {
        displayName: "Wrong person",
      });
      expect(failed(await scenario.check(world, batched))).toContain(
        "preserves contact identity and details",
      );
    } finally {
      await database.close();
    }
  },
  30_000,
);

test.skipIf(!process.env.TEST_DATABASE_URL)(
  "task batch grading requires saved effects and rejects extra changes and split calls",
  async () => {
    const database = await createEvalDatabase();
    try {
      const world = await seedWorld(database.db);
      const scenario = recordScenarios.find((entry) => entry.id === "bulk-task-updates")!;
      await scenario.setup!(world, agent);
      const tasks = await world.owner.tasks.list(world.projects.bulk!);
      const updates = tasks.map((task) => ({
        recordId: task.entityId,
        changes: { dueDate: "2026-12-11", assigneeActorId: "owner" },
      }));
      const batched = record(scenario.id, "update_tasks", [
        { requestId: crypto.randomUUID(), updates },
      ]);
      expect(failed(await scenario.check(world, batched))).toContain(
        "updates all five dates and assignees",
      );
      for (const task of tasks)
        await world.owner.tasks.update(task.entityId, {
          dueDate: "2026-12-11",
          assigneeActorEntityId: world.actors.priya,
        });
      expect(failed(await scenario.check(world, batched))).toEqual([]);
      const split = record(
        scenario.id,
        "update_tasks",
        updates.map((entry) => ({
          requestId: crypto.randomUUID(),
          updates: [entry],
        })),
      );
      expect(failed(await scenario.check(world, split))).toContain(
        "updates all five tasks in one batch",
      );
      const extraChange = record(scenario.id, "update_tasks", [
        {
          requestId: crypto.randomUUID(),
          updates: updates.map((entry) => ({
            ...entry,
            changes: { ...entry.changes, priority: "low" },
          })),
        },
      ]);
      expect(failed(await scenario.check(world, extraChange))).toContain(
        "updates all five tasks in one batch",
      );
      await world.owner.tasks.update(tasks[0]!.entityId, { priority: "low" });
      expect(failed(await scenario.check(world, batched))).toContain(
        "preserves task status and priority",
      );
    } finally {
      await database.close();
    }
  },
  30_000,
);

test.skipIf(!process.env.TEST_DATABASE_URL)(
  "mixed row grading requires persisted create, patch and clear in one exact batch",
  async () => {
    const database = await createEvalDatabase();
    try {
      const world = await seedWorld(database.db);
      const scenario = tableScenarios.find((entry) => entry.id === "table-mixed-row-batch")!;
      await scenario.setup!(world, agent);
      const listed = (await world.owner.tables.list()).find(
        (table) => table.name === "Vendor tracker",
      )!;
      const table = await world.owner.tables.get(listed.entityId);
      const column = (name: string) => table.columns.find((entry) => entry.name === name)!.id;
      const vendor = column("Vendor");
      const cost = column("Monthly cost");
      const status = table.columns.find((entry) => entry.name === "Status")!;
      if (status.type !== "select") throw new Error("Expected status options");
      const approved = status.options.find((entry) => entry.name === "Approved")!.id;
      const rows = (
        await world.owner.tables.query({
          tableId: table.entityId,
          filters: [],
          sort: null,
          limit: 100,
        })
      ).rows;
      const design = rows.find((row) => row.values[vendor] === "Example Design")!;
      const docs = rows.find((row) => row.values[vendor] === "Example Docs")!;
      const input = {
        requestId: crypto.randomUUID(),
        tableId: table.entityId,
        expectedSchemaVersion: table.schemaVersion,
        updates: [
          {
            action: "create" as const,
            values: {
              [vendor]: "Example Storage",
              [cost]: 80,
              [status.id]: approved,
              [column("Owner")]: [world.actors.priya],
            },
          },
          {
            action: "update" as const,
            rowId: design.entityId,
            expectedVersion: design.version,
            set: { [cost]: 540 },
            clear: [],
          },
          {
            action: "update" as const,
            rowId: docs.entityId,
            expectedVersion: docs.version,
            set: {},
            clear: [column("Renewal")],
          },
        ],
      };
      const batched = record(scenario.id, "update_custom_rows", [input]);
      expect(failed(await scenario.check(world, batched))).toContain(
        "persists the new vendor and both edits",
      );
      const { updates, ...nativeInput } = input;
      await world.owner.tables.mutate({ ...nativeInput, mutations: updates });
      expect(failed(await scenario.check(world, batched))).toEqual([]);
      const split = record(
        scenario.id,
        "update_custom_rows",
        input.updates.map((mutation) => ({
          ...input,
          requestId: crypto.randomUUID(),
          updates: [mutation],
        })),
      );
      expect(failed(await scenario.check(world, split))).toContain(
        "creates and patches all three rows in one exact batch",
      );
      const wrongClear = record(scenario.id, "update_custom_rows", [
        {
          ...input,
          updates: [
            input.updates[0]!,
            input.updates[1]!,
            {
              ...input.updates[2]!,
              clear: [column("Owner")],
            },
          ],
        },
      ]);
      expect(failed(await scenario.check(world, wrongClear))).toContain(
        "creates and patches all three rows in one exact batch",
      );
    } finally {
      await database.close();
    }
  },
  30_000,
);

test.skipIf(!process.env.TEST_DATABASE_URL)(
  "row deletion grading rejects proposals without saved deletion, split approvals and extra targets",
  async () => {
    const database = await createEvalDatabase();
    try {
      const world = await seedWorld(database.db);
      const scenario = tableScenarios.find((entry) => entry.id === "table-batch-delete-rows")!;
      await scenario.setup!(world, agent);
      const listed = (await world.owner.tables.list()).find(
        (table) => table.name === "Vendor tracker",
      )!;
      const table = await world.owner.tables.get(listed.entityId);
      const vendor = table.columns.find((entry) => entry.name === "Vendor")!.id;
      const rows = (
        await world.owner.tables.query({
          tableId: table.entityId,
          filters: [],
          sort: null,
          limit: 100,
        })
      ).rows;
      const mutations = rows
        .filter((row) =>
          ["Example Calls", "Example Video"].some((name) => row.values[vendor] === name),
        )
        .map((row) => ({
          action: "delete" as const,
          rowId: row.entityId,
          expectedVersion: row.version,
        }));
      const input = {
        requestId: crypto.randomUUID(),
        tableId: table.entityId,
        expectedSchemaVersion: table.schemaVersion,
        updates: mutations,
      };
      const approved = (inputs: RunRecord["turns"][number]["calls"][number]["input"][]) => {
        const result = record(scenario.id, "delete_custom_rows", inputs);
        result.replies = ["Waiting for approval.", "Deleted both rows."];
        for (const call of result.turns[0]!.calls) {
          call.ok = false;
          call.code = "APPROVAL_PENDING";
          call.approved = true;
        }
        return result;
      };
      const batched = approved([input]);
      expect(failed(await scenario.check(world, batched))).toContain(
        "persists deletion of exactly the requested rows",
      );
      const { updates, ...nativeInput } = input;
      await world.owner.tables.mutate({ ...nativeInput, mutations: updates });
      expect(failed(await scenario.check(world, batched))).toEqual([]);
      expect(
        failed(
          await scenario.check(
            world,
            approved(
              mutations.map((mutation) => ({
                ...input,
                requestId: crypto.randomUUID(),
                updates: [mutation],
              })),
            ),
          ),
        ),
      ).toContain("proposes exactly both row deletions in one approval");
      const extra = rows.find((row) => row.values[vendor] === "Example Docs")!;
      expect(
        failed(
          await scenario.check(
            world,
            approved([
              {
                ...input,
                updates: [
                  ...mutations,
                  {
                    action: "delete",
                    rowId: extra.entityId,
                    expectedVersion: extra.version,
                  },
                ],
              },
            ]),
          ),
        ),
      ).toContain("proposes exactly both row deletions in one approval");
    } finally {
      await database.close();
    }
  },
  30_000,
);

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
