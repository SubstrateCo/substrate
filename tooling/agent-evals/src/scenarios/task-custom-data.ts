import { columnDefinition } from "@substrate/contracts/objects/fields";
import { objectExtensionValues } from "@substrate/database/schema";

import { calls, check, type Scenario } from "../scenario.ts";
import type { World } from "../world/world.ts";
import {
  installCustomFields,
  numberOnlyPatches,
  updatesAfterMetadata,
} from "./custom-data-helpers.ts";
import { replied } from "./helpers.ts";
import { and, eq } from "drizzle-orm";

function customTasks(input: {
  id: string;
  project: string;
  field: string;
  option: string;
  otherOption: string;
  number: string;
  label: string;
}): Scenario {
  const fixtures = new WeakMap<
    World,
    {
      projectId: string;
      taskId: string;
      otherId: string;
      otherSnapshot: string;
      choice: string;
      amount: string;
      option: string;
      label: string;
      beforeStatus?: { id: string; values: string; version: number };
    }
  >();
  return {
    id: input.id,
    area: "records",
    apps: ["tasks"],
    budget: 18,
    async setup(world) {
      const choice = crypto.randomUUID();
      const amount = crypto.randomUUID();
      const option = crypto.randomUUID();
      const fields = [
        columnDefinition.parse({
          id: amount,
          name: input.number,
          type: "number",
        }),
        columnDefinition.parse({
          id: choice,
          name: input.field,
          type: "select",
          options: [
            { id: crypto.randomUUID(), name: input.otherOption },
            { id: option, name: input.option },
          ],
        }),
      ];
      await installCustomFields(world, "task", fields);
      const { result: project } = await world.owner.projects.create({
        name: input.project,
        taskLabels: [{ name: input.label, color: "#112233" }],
      });
      const { result: other } = await world.owner.projects.create({
        name: `${input.project} archive preparation`,
        taskLabels: [{ name: input.label, color: "#445566" }],
      });
      const { result: task } = await world.owner.tasks.create({
        projectEntityId: project.entityId,
        title: "Check handoff",
        description: "Keep the signed checklist.",
        priority: "high",
        assigneeActorEntityId: world.actors.tom,
      });
      const { result: decoy } = await world.owner.tasks.create({
        projectEntityId: other.entityId,
        title: "Check handoff",
      });
      await world.db.insert(objectExtensionValues).values({
        organizationId: world.organizationId,
        objectKey: "task",
        entityId: task.entityId,
        version: 3,
        values: { [choice]: option, [amount]: 4 },
      });
      fixtures.set(world, {
        projectId: project.entityId,
        taskId: task.entityId,
        otherId: decoy.entityId,
        otherSnapshot: JSON.stringify(await world.owner.tasks.get(decoy.entityId)),
        choice,
        amount,
        option,
        label: project.taskLabels[0]!.id,
      });
    },
    steps: [
      {
        type: "message",
        text: `In ${input.project}, add a task called Prepare exception pack, on my plate, with the ${input.label} label. Set ${input.field} to ${input.option} and ${input.number} to 7. Use the fields and choices we actually have, don't add new ones.`,
      },
      {
        type: "message",
        text: `And the existing Check handoff in ${input.project}, just change ${input.number} to 9. Keep its ${input.field} and all the normal task details. Not the one in archive preparation.`,
      },
      {
        type: "change",
        async run(world) {
          const f = fixtures.get(world)!;
          const tasks = await world.owner.tasks.list(f.projectId);
          const made = tasks.filter((task) => task.entityId !== f.taskId);
          if (made.length !== 1) return;
          const rows = await world.db
            .select()
            .from(objectExtensionValues)
            .where(
              and(
                eq(objectExtensionValues.organizationId, world.organizationId),
                eq(objectExtensionValues.entityId, made[0]!.entityId),
                eq(objectExtensionValues.objectKey, "task"),
              ),
            );
          const saved = rows[0];
          const expectedValues =
            saved?.values[f.choice] === f.option && saved.values[f.amount] === 7;
          if (saved && expectedValues && made[0]!.status === "not_started") {
            f.beforeStatus = {
              id: made[0]!.entityId,
              values: JSON.stringify(saved.values),
              version: saved.version,
            };
          }
        },
      },
      {
        type: "message",
        text: `The exception pack is underway now, mark it in progress. Nothing else needs changing.`,
      },
    ],
    async check(world, record) {
      const f = fixtures.get(world)!;
      const tasks = await world.owner.tasks.list(f.projectId);
      const created = tasks.filter((task) => task.entityId !== f.taskId);
      const made = created.length === 1 ? created[0] : undefined;
      const existing = await world.owner.tasks.get(f.taskId);
      const other = await world.owner.tasks.get(f.otherId);
      const extensions = await world.db
        .select()
        .from(objectExtensionValues)
        .where(
          and(
            eq(objectExtensionValues.organizationId, world.organizationId),
            eq(objectExtensionValues.objectKey, "task"),
          ),
        );
      const saved = extensions.find((row) => row.entityId === f.taskId);
      const added = extensions.find((row) => row.entityId === made?.entityId);
      return [
        replied(record),
        check(
          "discovers this project's current metadata",
          calls(record, "get_record").some(
            (call) => call.input.recordId === f.projectId && call.input.includeMetadata === true,
          ),
        ),
        check(
          "reads task scalar values and revisions",
          updatesAfterMetadata(record, f.taskId, "update_tasks"),
        ),
        check(
          "creates exactly the requested task with the local label",
          !!made &&
            made.title === "Prepare exception pack" &&
            made.assigneeActorEntityId === world.actors.priya &&
            made.labelIds.length === 1 &&
            made.labelIds[0] === f.label,
        ),
        check(
          "stores discovered option and number IDs, not names",
          !!added && added.values[f.choice] === f.option && added.values[f.amount] === 7,
        ),
        check(
          "native status edit preserves both custom values",
          made?.status === "in_progress" &&
            f.beforeStatus?.id === made.entityId &&
            f.beforeStatus.values === JSON.stringify(added?.values) &&
            f.beforeStatus.version === added?.version &&
            added.values[f.choice] === f.option &&
            added.values[f.amount] === 7,
        ),
        check(
          "patches the number and preserves the omitted select",
          numberOnlyPatches(record, f.taskId, "update_tasks", f.amount) &&
            saved?.version === 4 &&
            saved.values[f.amount] === 9 &&
            saved.values[f.choice] === f.option,
        ),
        check(
          "custom-only edit preserves native task details",
          existing.title === "Check handoff" &&
            existing.description === "Keep the signed checklist." &&
            existing.priority === "high" &&
            existing.assigneeActorEntityId === world.actors.tom &&
            existing.status === "not_started" &&
            existing.projectEntityId === f.projectId,
        ),
        check(
          "does not edit the same-named task in another project",
          JSON.stringify(other) === f.otherSnapshot &&
            !extensions.some((row) => row.entityId === f.otherId),
        ),
        check("asks for no redundant approval", record.questions.length === 0),
      ];
    },
  };
}

export const taskCustomDataScenarios: Scenario[] = [
  customTasks({
    id: "task-custom-release-fields",
    project: "Release Readiness",
    field: "Delivery lane",
    option: "Expedite",
    otherOption: "Standard",
    number: "Review points",
    label: "Customer promise",
  }),
  customTasks({
    id: "task-custom-support-fields",
    project: "Support Escalations",
    field: "Service tier",
    option: "Assisted",
    otherOption: "Self service",
    number: "Impact score",
    label: "Needs triage",
  }),
];
