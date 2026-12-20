import { z } from "zod";

export const taskLayoutItemValues = [
  "status",
  "assignee",
  "dueDate",
  "priority",
  "labels",
  "blockers",
  "description",
  "subtasks",
  "links",
  "attachments",
  "sourceAttachments",
  "discussion",
  "context",
] as const;

export const taskLayoutPlacement = z
  .strictObject({
    x: z.number().int().min(0).max(11),
    y: z.number().int().min(0),
    w: z.number().int().min(1).max(12),
    h: z.number().int().min(1).max(100),
  })
  .refine((value) => value.x + value.w <= 12, "Block exceeds the twelve-column grid.");
export type TaskLayoutPlacement = z.infer<typeof taskLayoutPlacement>;

export const taskLayoutSection = z
  .strictObject({
    id: z.uuid(),
    name: z.string().trim().min(1).max(200),
    columns: z.union([z.literal(1), z.literal(2)]),
    collapsed: z.boolean(),
    items: z.array(z.union([z.enum(taskLayoutItemValues), z.uuid()])),
    placements: z.record(z.string(), taskLayoutPlacement).optional(),
  })
  .superRefine((section, ctx) => {
    for (const id of Object.keys(section.placements ?? {})) {
      if (!section.items.includes(id))
        ctx.addIssue({
          code: "custom",
          path: ["placements", id],
          message: "Placement must refer to an item in this section.",
        });
    }
  });
export type TaskLayoutSection = z.infer<typeof taskLayoutSection>;

export const taskLayout = z.strictObject({
  id: z.uuid(),
  name: z.string().trim().min(1).max(200),
  sections: z.array(taskLayoutSection),
});
export type TaskLayout = z.infer<typeof taskLayout>;

export function standardTaskLayout(id: string): TaskLayout {
  return {
    id,
    name: "Standard",
    sections: [
      {
        id,
        name: "Task",
        columns: 2,
        collapsed: false,
        items: [...taskLayoutItemValues],
      },
    ],
  };
}
