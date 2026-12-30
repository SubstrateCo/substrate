import { organizationId } from "./workspace.ts";
import { z } from "zod";

export const newWorkspaceLabel = z.strictObject({
  name: z.string().trim().min(1, "Enter a label name.").max(80, "Use 80 characters or fewer."),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a six-digit hex color, such as #ef4444."),
});
export const workspaceLabel = newWorkspaceLabel.extend({ id: z.uuid() });
export type WorkspaceLabel = z.infer<typeof workspaceLabel>;
export const workspaceLabelIds = z
  .array(z.uuid())
  .max(100)
  .refine((ids) => new Set(ids).size === ids.length, "Supply each label ID only once.");

export const labelChanges = newWorkspaceLabel
  .partial()
  .extend({ archived: z.boolean().optional() })
  .refine(
    ({ name, color, archived }) =>
      name !== undefined || color !== undefined || archived !== undefined,
    "Supply a name, color or archive state.",
  );
export const labelDelta = z
  .strictObject({
    add: workspaceLabelIds.min(1).optional(),
    remove: workspaceLabelIds.min(1).optional(),
  })
  .refine(({ add, remove }) => add?.length || remove?.length, "Supply a label to add or remove.")
  .refine(
    ({ add, remove }) => !add?.some((id) => remove?.includes(id)),
    "A label cannot be added and removed together.",
  );

export const labelMutation = z.discriminatedUnion("action", [
  z.strictObject({
    organizationId,
    action: z.literal("create"),
    ...newWorkspaceLabel.shape,
  }),
  labelChanges.safeExtend({
    organizationId,
    action: z.literal("update"),
    id: z.uuid(),
  }),
  z.strictObject({ organizationId, action: z.literal("delete"), id: z.uuid() }),
  labelDelta.safeExtend({
    organizationId,
    action: z.literal("assign"),
    recordId: z.uuid(),
  }),
]);

type WithoutWorkspace<T> = T extends unknown ? Omit<T, "organizationId"> : never;
export type LabelMutation = WithoutWorkspace<z.input<typeof labelMutation>>;
