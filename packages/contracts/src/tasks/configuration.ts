import { fieldAvailabilityObject, lookupField } from "../objects/fields.ts";
import { lookupTargets } from "../objects/relations.ts";
import { variantCatalog } from "../objects/variants.ts";
import { inputOwnership } from "../owned-input.ts";
import { standardTaskLayout, taskLayout } from "./layouts.ts";
import { taskStatusLabels, taskStatusValues } from "./status.ts";
import { z } from "zod";

export const taskConfigurationLimits = { fields: 50, layouts: 100 } as const;

const scalarTaskField = z.strictObject({
  id: z.uuid(),
  name: z.string().trim().min(1).max(200),
  type: z.enum(["text", "number", "boolean"]),
});
const reference = {
  id: z.uuid().toLowerCase(),
  name: z.string().trim().min(1).max(100),
  multiple: z.boolean(),
};
export const taskField = z.union([
  scalarTaskField,
  z.strictObject({ ...reference, type: z.literal("relation"), target: fieldAvailabilityObject }),
  z.strictObject({ ...reference, type: z.literal("people") }),
  lookupField,
]);
export type TaskField = z.infer<typeof taskField>;

export const projectTaskConfiguration = z.strictObject({
  catalog: variantCatalog,
  revision: z.number().int().nonnegative(),
  catalogRevision: z.number().int().nonnegative(),
  extensionSchemaVersion: z.number().int().nonnegative(),
  layouts: z.array(taskLayout),
  layoutByVariant: z.record(z.uuid(), z.uuid()),
  positions: z.record(z.uuid(), z.strictObject({ x: z.number(), y: z.number() })),
  fields: z.array(taskField),
  lookupTargets: lookupTargets.optional(),
  canEdit: z.boolean(),
});
export type ProjectTaskConfiguration = z.infer<typeof projectTaskConfiguration>;

export const publishProjectTaskConfiguration = projectTaskConfiguration
  .omit({
    canEdit: true,
    revision: true,
    catalogRevision: true,
    extensionSchemaVersion: true,
    lookupTargets: true,
  })
  .extend({ expectedRevision: z.number().int().nonnegative() });
export type PublishProjectTaskConfiguration = z.infer<typeof publishProjectTaskConfiguration>;

const publication = inputOwnership(publishProjectTaskConfiguration);
export const taskConfigurationRequest = publishProjectTaskConfiguration.transform(publication.own);
export const readTaskPublication = publication.read;
export type TaskPublicationInput = Parameters<typeof readTaskPublication>[0];

function implicitId(projectEntityId: string, index: number): string {
  const suffix = (BigInt(`0x${projectEntityId.slice(-12)}`) ^ BigInt(index))
    .toString(16)
    .padStart(12, "0");
  return `${projectEntityId.slice(0, -12)}${suffix}`;
}

export function standardTaskConfiguration(projectEntityId: string): ProjectTaskConfiguration {
  const variantId = implicitId(projectEntityId, 1);
  const lifecycleId = implicitId(projectEntityId, 2);
  const layoutId = implicitId(projectEntityId, 3);
  const states = taskStatusValues.map((status, index) => ({
    id: implicitId(projectEntityId, index + 4),
    name: taskStatusLabels[status],
    category: status,
  }));
  return {
    catalog: {
      defaultVariantId: variantId,
      variants: [{ id: variantId, name: "Task", fields: [], lifecycleId }],
      lifecycles: [
        {
          id: lifecycleId,
          name: "Standard",
          initialStateId: states[0]!.id,
          states,
        },
      ],
    },
    revision: 0,
    catalogRevision: 0,
    extensionSchemaVersion: 0,
    layouts: [standardTaskLayout(layoutId)],
    layoutByVariant: { [variantId]: layoutId },
    positions: {},
    fields: [],
    canEdit: false,
  };
}
