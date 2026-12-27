import type { RunRecord } from "../runner.ts";
import type { ScenarioAgent } from "../scenario.ts";
import { createEvalDatabase } from "../world/database.ts";
import { seedWorld } from "../world/world.ts";
import { batchCapabilityScenarios } from "./batch-capabilities.ts";
import { expect, test } from "bun:test";

const agent: ScenarioAgent = {
  id: crypto.randomUUID(),
  actorId: crypto.randomUUID(),
  conversationId: crypto.randomUUID(),
  directory: "",
  async remember() {},
};

function run(tool: string, inputs: readonly object[]): RunRecord {
  return {
    scenario: "fixture",
    model: "fixture",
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

for (const operation of ["link", "unlink"] as const) {
  test.skipIf(!process.env.TEST_DATABASE_URL)(
    `${operation} batch grading rejects no-op, split and extra relationships`,
    async () => {
      const database = await createEvalDatabase();
      try {
        const world = await seedWorld(database.db);
        const scenario = batchCapabilityScenarios.find(
          (entry) => entry.id === `batch-${operation}-tasks`,
        )!;
        await scenario.setup!(world, agent);
        const tool = "update_record_links";
        const links = [
          {
            linked: operation === "link",
            recordId: world.tasks.pricingPage!,
            otherRecordId: world.tasks.checkoutBug!,
            relation: "blocked_by",
          },
          {
            linked: operation === "link",
            recordId: world.tasks.pricingPage!,
            otherRecordId: world.tasks.homepageCopy!,
            relation: "related_to",
          },
        ];
        const batched = run(tool, [{ requestId: crypto.randomUUID(), updates: links }]);
        const failures = async (record: RunRecord) =>
          (await scenario.check(world, record))
            .filter((entry) => !entry.pass)
            .map((entry) => entry.name);
        expect(await failures(batched)).toContain(
          `persists exactly the requested ${operation} effects`,
        );
        if (operation === "link") {
          await world.owner.tasks.addLink(
            world.tasks.pricingPage!,
            "blocked_by",
            world.tasks.checkoutBug!,
          );
          await world.owner.tasks.addLink(
            world.tasks.pricingPage!,
            "related_to",
            world.tasks.homepageCopy!,
          );
        } else {
          for (const link of await world.owner.tasks.listLinks(world.tasks.pricingPage!)) {
            if (
              link.source?.entityId !== world.tasks.analytics &&
              link.target?.entityId !== world.tasks.analytics
            )
              await world.owner.tasks.removeLink(world.tasks.pricingPage!, link.id);
          }
        }
        expect(await failures(batched)).toEqual([]);
        expect(
          await failures(
            run(
              tool,
              links.map((link) => ({
                requestId: crypto.randomUUID(),
                updates: [link],
              })),
            ),
          ),
        ).toContain(`${operation}s exactly both relationships in one batch`);
        expect(
          await failures(
            run(tool, [
              {
                requestId: crypto.randomUUID(),
                updates: [
                  ...links,
                  {
                    linked: operation === "link",
                    recordId: world.tasks.pricingPage!,
                    otherRecordId: world.tasks.analytics!,
                    relation: "related_to",
                  },
                ],
              },
            ]),
          ),
        ).toContain(`${operation}s exactly both relationships in one batch`);
        expect(
          await failures(
            run(tool, [
              {
                requestId: crypto.randomUUID(),
                updates: links.map((link) => ({ ...link, linked: operation !== "link" })),
              },
            ]),
          ),
        ).toContain(`${operation}s exactly both relationships in one batch`);
      } finally {
        await database.close();
      }
    },
    30_000,
  );
}

test.skipIf(!process.env.TEST_DATABASE_URL)(
  "header grading rejects full detail, separate reads and extra IDs",
  async () => {
    const database = await createEvalDatabase();
    try {
      const world = await seedWorld(database.db);
      const scenario = batchCapabilityScenarios.find(
        (entry) => entry.id === "batch-record-headers",
      )!;
      const recordIds = [world.projects.hiring!, world.tasks.pricingPage!, world.contacts.elena!];
      const graded = async (inputs: readonly object[]) => {
        const record = run("get_records", inputs);
        record.replies = [
          "Hiring: project. Pricing page redesign: task. Elena Examplebuyer: contact.",
        ];
        return (await scenario.check(world, record))
          .filter((entry) => !entry.pass)
          .map((entry) => entry.name);
      };
      expect(await graded([{ recordIds, projection: "header" }])).toEqual([]);
      for (const inputs of [
        [{ recordIds, projection: "full" }],
        recordIds.map((recordId) => ({ recordId, projection: "header" })),
        [{ recordIds: [...recordIds, world.tasks.checkoutBug!], projection: "header" }],
      ]) {
        expect(await graded(inputs)).toContain("reads exactly three headers in one batch");
      }
    } finally {
      await database.close();
    }
  },
  30_000,
);

test.skipIf(!process.env.TEST_DATABASE_URL)(
  "shared patch grading requires persisted effects, shared input and compact returns",
  async () => {
    const database = await createEvalDatabase();
    try {
      const world = await seedWorld(database.db);
      const scenario = batchCapabilityScenarios.find(
        (entry) => entry.id === "batch-shared-task-patch",
      )!;
      await scenario.setup!(world, agent);
      const recordIds = [world.tasks.pricingPage!, world.tasks.checkoutBug!];
      const changes = { priority: "urgent", dueDate: null };
      const input = { requestId: crypto.randomUUID(), recordIds, changes, returning: "ids" };
      const failures = async (record: RunRecord) =>
        (await scenario.check(world, record))
          .filter((entry) => !entry.pass)
          .map((entry) => entry.name);
      expect(await failures(run("update_tasks", [input]))).toContain(
        "persists the shared priority and date clear",
      );
      for (const id of recordIds)
        await world.owner.tasks.update(id, { priority: "urgent", dueDate: null });
      expect(await failures(run("update_tasks", [input]))).toEqual([]);
      expect(
        await failures(
          run("update_tasks", [
            {
              requestId: crypto.randomUUID(),
              updates: recordIds.map((recordId) => ({
                recordId,
                changes,
              })),
              returning: "ids",
            },
          ]),
        ),
      ).toContain("uses exactly one shared patch with compact returns");
      expect(await failures(run("update_tasks", [{ ...input, returning: "detail" }]))).toContain(
        "uses exactly one shared patch with compact returns",
      );
      await world.owner.tasks.update(world.tasks.homepageCopy!, { priority: "urgent" });
      expect(await failures(run("update_tasks", [input]))).toContain(
        "preserves omitted task fields and unrelated tasks",
      );
    } finally {
      await database.close();
    }
  },
  30_000,
);
