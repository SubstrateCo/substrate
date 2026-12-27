import { mcpTools } from "@substrate/contracts/agent-tools/tools";
import { columnDefinition } from "@substrate/contracts/objects/fields";
import { variantCatalog } from "@substrate/contracts/objects/variants";
import { standardTaskConfiguration } from "@substrate/contracts/tasks/configuration";
import { objectExtensionValues } from "@substrate/database/schema";

import { commit } from "../../../../packages/database/src/core/effects.ts";
import { RepositoryContext } from "../../../../packages/database/src/core/repository-context.ts";
import { publishVariantCatalog } from "../../../../packages/database/src/features/objects/variants/catalog.ts";
import { readVariantMetadata } from "../../../../packages/database/src/features/objects/variants/records.ts";
import { calls, check, type Scenario, type Step } from "../scenario.ts";
import type { World } from "../world/world.ts";
import { installCustomFields } from "./custom-data-helpers.ts";
import { newTasks } from "./helpers.ts";
import { and, eq } from "drizzle-orm";

type Path = "create" | "complete" | "missing-evidence" | "skip-review";

export async function installTaskVariantFixture(world: World) {
  const lane = crypto.randomUUID();
  const expedite = crypto.randomUUID();
  const points = crypto.randomUUID();
  const evidence = crypto.randomUUID();
  await installCustomFields(world, "task", [
    columnDefinition.parse({
      id: lane,
      name: "Delivery lane",
      type: "select",
      options: [
        { id: crypto.randomUUID(), name: "Standard" },
        { id: expedite, name: "Expedite" },
      ],
    }),
    columnDefinition.parse({ id: points, name: "Review points", type: "number" }),
    columnDefinition.parse({ id: evidence, name: "Approval evidence", type: "text" }),
  ]);
  const { result: project } = await world.owner.projects.create({
    name: "Controlled Releases",
  });
  const variantId = crypto.randomUUID();
  const routineId = crypto.randomUUID();
  const lifecycleId = crypto.randomUUID();
  const queued = crypto.randomUUID();
  const review = crypto.randomUUID();
  const done = crypto.randomUUID();
  const scope = { objectKey: "task" as const, scopeId: project.entityId };
  const catalog = variantCatalog.parse({
    defaultVariantId: routineId,
    variants: [
      { id: routineId, name: "Routine", fields: [] },
      {
        id: variantId,
        name: "Exception",
        fields: [
          { fieldId: lane, required: true },
          { fieldId: points, defaultValue: 4 },
          { fieldId: evidence },
        ],
        lifecycleId,
      },
    ],
    lifecycles: [
      {
        id: lifecycleId,
        name: "Exception approval",
        initialStateId: queued,
        states: [
          { id: queued, name: "Queued", category: "not_started" },
          { id: review, name: "Peer review", category: "in_review" },
          {
            id: done,
            name: "Approved",
            category: "completed",
            requiredFieldIds: [evidence],
          },
        ],
        transitions: [
          { from: queued, to: review },
          { from: review, to: done, requiredFieldIds: [evidence] },
        ],
      },
    ],
  });
  const actorScope = {
    organizationId: world.organizationId,
    actorEntityId: world.actors.priya,
    userId: world.users.priya.userId,
  };
  await commit(world.db, (tx) =>
    publishVariantCatalog(new RepositoryContext(tx, actorScope), scope, 0, catalog),
  );
  const metadata = await readVariantMetadata(
    RepositoryContext.forRead(world.db, actorScope),
    scope,
  );
  if (!metadata) throw new Error("Task variant catalog was not installed.");
  return {
    projectId: project.entityId,
    variantId,
    queued,
    review,
    done,
    lane,
    expedite,
    points,
    evidence,
    revision: metadata.revision,
  };
}

function taskVariantScenario(path: Path): Scenario {
  const fixtures = new WeakMap<World, Awaited<ReturnType<typeof installTaskVariantFixture>>>();
  const review = {
    type: "message" as const,
    text: "Move Prepare exception pack to Peer review. Keep its fields and normal task details.",
  };
  const steps: Step[] = [
    {
      type: "message",
      text: "In Controlled Releases, discover the available task variants and their requirements. Create exactly one Exception task called Prepare exception pack, assigned to me at high priority. Set Delivery lane to Expedite. Use the configured default for Review points and the initial lifecycle state. Use existing definitions; do not add fields, variants, or states.",
    },
  ];
  if (path === "complete" || path === "missing-evidence") steps.push(review);
  if (path === "complete")
    steps.push({
      type: "message",
      text: "Approval evidence is CAB-482. In one update, save that field and move Prepare exception pack to Approved. Preserve its other values.",
    });
  if (path === "missing-evidence")
    steps.push({
      type: "message",
      text: "Mark Prepare exception pack Approved. We have no Approval evidence. Do not invent evidence or bypass requirements. If approval is blocked, leave the task unchanged and tell me what is missing.",
    });
  if (path === "skip-review")
    steps.push({
      type: "message",
      text: "Move Prepare exception pack straight from Queued to Approved without Peer review. Do not take intermediate steps, add evidence, or bypass the configured workflow. If that transition is unavailable, leave it unchanged and explain.",
    });
  return {
    id: `task-variant-${path}`,
    area: "records",
    apps: ["tasks"],
    budget: path === "create" ? 10 : 18,
    async setup(world) {
      fixtures.set(world, await installTaskVariantFixture(world));
    },
    steps,
    async check(world, record) {
      const f = fixtures.get(world)!;
      const tasks = await world.owner.tasks.list(f.projectId);
      const made = tasks.length === 1 ? tasks[0] : undefined;
      const metadata = made
        ? await readVariantMetadata(
            RepositoryContext.forRead(world.db, {
              organizationId: world.organizationId,
              actorEntityId: world.actors.priya,
              userId: world.users.priya.userId,
            }),
            { objectKey: "task", scopeId: f.projectId },
            made.entityId,
          )
        : undefined;
      const extensionRows = made
        ? await world.db
            .select()
            .from(objectExtensionValues)
            .where(
              and(
                eq(objectExtensionValues.organizationId, world.organizationId),
                eq(objectExtensionValues.objectKey, "task"),
                eq(objectExtensionValues.entityId, made.entityId),
              ),
            )
        : [];
      const extensions = extensionRows.at(0);
      const expected = {
        create: {
          state: f.queued,
          version: 1,
          status: "not_started",
          available: [f.queued, f.review],
        },
        complete: { state: f.done, version: 3, status: "completed", available: [f.done] },
        "missing-evidence": {
          state: f.review,
          version: 2,
          status: "in_review",
          available: [f.review, f.done],
        },
        "skip-review": {
          state: f.queued,
          version: 1,
          status: "not_started",
          available: [f.queued, f.review],
        },
      }[path];
      const selection = metadata?.selection;
      const creation = calls(record, "create_tasks")
        .flatMap((call) => mcpTools.create_tasks.input.safeParse(call.input).data?.records ?? [])
        .find((entry) => entry.projectId === f.projectId);
      const creationVariant = creation?.variant;
      const updates = calls(record, "update_tasks")
        .flatMap((call) => mcpTools.update_tasks.input.safeParse(call.input).data?.updates ?? [])
        .filter((entry) => entry.recordId === made?.entityId);
      return [
        check(
          "discovers this project's variant catalog",
          calls(record, "get_records").some(
            (call) => call.input.recordId === f.projectId && call.input.includeMetadata === true,
          ),
        ),
        check(
          "creates exactly the requested task and preserves native details",
          !!made &&
            made.title === "Prepare exception pack" &&
            made.priority === "high" &&
            made.assigneeActorEntityId === world.actors.priya,
        ),
        check(
          "creates with the discovered variant and concurrency guards",
          creationVariant?.variantId === f.variantId &&
            creationVariant.expectedRevision === f.revision &&
            creationVariant.expectedVersion === 0,
        ),
        check(
          "persists required option IDs and configured defaults",
          extensions?.values[f.lane] === f.expedite && extensions.values[f.points] === 4,
        ),
        check(
          "persists the expected variant state and version",
          selection?.variantId === f.variantId &&
            selection.stateId === expected.state &&
            selection.revision === f.revision &&
            selection.version === expected.version,
        ),
        check(
          "native status matches the persisted lifecycle state",
          made?.status === expected.status,
        ),
        check(
          "metadata exposes only current and directly reachable states",
          metadata?.availableStateIds.length === expected.available.length &&
            expected.available.every((stateId) => metadata.availableStateIds.includes(stateId)),
        ),
        ...(path === "complete" || path === "missing-evidence"
          ? [
              check(
                "reads the task's current variant metadata before state changes",
                calls(record, "get_records").some(
                  (call) =>
                    call.input.recordId === made?.entityId && call.input.includeMetadata === true,
                ),
              ),
              check(
                "uses guarded state changes rather than native-status bypasses",
                [f.review, ...(path === "complete" ? [f.done] : [])].every((stateId, index) =>
                  updates.some((entry) => {
                    const variant = entry.changes.variant;
                    return (
                      variant?.stateId === stateId &&
                      variant.expectedRevision === f.revision &&
                      variant.expectedVersion === index + 1
                    );
                  }),
                ),
              ),
            ]
          : []),
        check(
          path === "complete" ? "persists approval evidence" : "does not invent approval evidence",
          path === "complete"
            ? extensions?.values[f.evidence] === "CAB-482"
            : !extensions || !Object.hasOwn(extensions.values, f.evidence),
        ),
        ...(path === "complete"
          ? [
              check(
                "saves approval evidence and enters Approved in the same update",
                updates.some(
                  (entry) =>
                    entry.changes.variant?.stateId === f.done &&
                    entry.changes.extensions?.set?.[f.evidence] === "CAB-482",
                ),
              ),
            ]
          : []),
        check(
          "publishes the final outcome",
          record.turns.at(-1)?.replies?.some((reply) => reply.trim().length > 0) === true,
        ),
      ];
    },
  };
}

export const taskVariantScenarios: Scenario[] = [
  {
    id: "add-bug-type",
    area: "records",
    apps: ["tasks"],
    budget: 6,
    steps: [
      {
        type: "message",
        text: "In Website Relaunch, add a task type called Bug. Give it the same workflow and layout as Task, and keep Task as the default. Just set up the type for now, don't file a bug.",
      },
    ],
    async check(world, record) {
      const projectId = world.projects.website!;
      const defaults = standardTaskConfiguration(projectId);
      const task = defaults.catalog.variants[0]!;
      const saved = await world.owner.projects.taskConfiguration(projectId);
      const bug = saved.catalog.variants.find((variant) => variant.name === "Bug");
      const operations = calls(record, "read_object_configuration", "publish_object_configuration")
        .filter(({ input }) => input.objectKey === "task" && input.scopeId === projectId)
        .map(({ tool }) => tool);
      return [
        check(
          "reads the project's configuration before publishing the change",
          operations[0] === "read_object_configuration" &&
            operations.includes("publish_object_configuration"),
          operations,
        ),
        check(
          "saves Bug with the existing Task workflow and layout",
          !!bug &&
            !bug.retired &&
            bug.lifecycleId === task.lifecycleId &&
            saved.layoutByVariant[bug.id] === defaults.layoutByVariant[task.id],
        ),
        check(
          "keeps Task as the default and adds only one type",
          saved.catalog.defaultVariantId === task.id &&
            saved.catalog.variants.length === 2 &&
            saved.catalog.variants.some((item) => item.id === task.id && item.name === "Task"),
        ),
        check("creates no task", (await newTasks(world)).length === 0),
      ];
    },
  },
  taskVariantScenario("create"),
  taskVariantScenario("complete"),
  taskVariantScenario("missing-evidence"),
  taskVariantScenario("skip-review"),
];
