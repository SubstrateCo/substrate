import { variantWrite } from "./objects/variants.ts";
import { taskStatusValues } from "./tasks/status.ts";
import { utcTimestamp } from "./timestamps.ts";
import { z } from "zod";

const sourceFields = {
  id: z.uuid().toLowerCase(),
  name: z.string().trim().min(1).max(80),
  enabled: z.boolean(),
};

export const inboxSource = z.discriminatedUnion("kind", [
  z.strictObject({
    ...sourceFields,
    kind: z.literal("tasks"),
    projectId: z.uuid().toLowerCase().nullable(),
  }),
  z.strictObject({
    ...sourceFields,
    kind: z.literal("channel"),
    conversationId: z.uuid().toLowerCase(),
  }),
]);
export type InboxSource = z.infer<typeof inboxSource>;

export const inboxConfig = z.strictObject({
  revision: z.int().nonnegative(),
  defaultView: z.boolean(),
  sources: z
    .array(inboxSource)
    .max(50)
    .superRefine((sources, ctx) => {
      const ids = new Set<string>();
      const scopes = new Set<string>();
      for (const [index, source] of sources.entries()) {
        const scope =
          source.kind === "tasks"
            ? `tasks:${source.projectId}`
            : `channel:${source.conversationId}`;
        if (ids.has(source.id) || scopes.has(scope)) {
          ctx.addIssue({ code: "custom", path: [index], message: "Each source must be unique." });
        }
        ids.add(source.id);
        scopes.add(scope);
      }
    }),
});
export type InboxConfig = z.infer<typeof inboxConfig>;

// Only immutable source lists from a validated write can cross into the repository unchanged.
const validatedSources = new WeakSet<object>();
export const inboxConfigWrite = inboxConfig.extend({
  sources: inboxConfig.shape.sources.transform((sources) => {
    for (const source of sources) Object.freeze(source);
    Object.freeze(sources);
    validatedSources.add(sources);
    return sources;
  }),
});
export const inboxConfigForStorage = inboxConfig.extend({
  sources: z
    .custom<InboxSource[]>((value) => Array.isArray(value) && validatedSources.has(value))
    .or(inboxConfig.shape.sources),
});

export const defaultInboxConfig: InboxConfig = {
  revision: 0,
  defaultView: false,
  sources: [
    {
      id: "030b125a-3b3c-4e30-a8ae-5b6b3f6c5611",
      name: "My tasks",
      kind: "tasks",
      projectId: null,
      enabled: true,
    },
  ],
};

export const inboxQuery = z.strictObject({
  limit: z.int().min(1).max(100).optional(),
  cursor: z.string().min(1).max(1024).optional(),
});
export type InboxQuery = z.infer<typeof inboxQuery>;

export const inboxItem = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("task"),
    sourceId: z.uuid(),
    entityId: z.uuid(),
    title: z.string(),
    projectId: z.uuid(),
    projectName: z.string(),
    dueDate: z.string().nullable(),
    status: z.enum(taskStatusValues),
    completion: z
      .union([
        z.strictObject({ status: z.literal("completed") }),
        z.strictObject({ variant: variantWrite.required({ stateId: true }) }),
      ])
      .nullable(),
  }),
  z.strictObject({
    kind: z.literal("thread"),
    sourceId: z.uuid(),
    conversationId: z.uuid(),
    messageId: z.uuid(),
    excerpt: z.string(),
    authorName: z.string(),
    createdAt: utcTimestamp,
  }),
]);
export type InboxItem = z.infer<typeof inboxItem>;

export const inboxPage = z.strictObject({
  config: inboxConfig,
  total: z.int().nonnegative(),
  counts: z.record(z.uuid(), z.int().nonnegative()),
  items: z.array(inboxItem),
  nextCursor: z.string().nullable(),
});
export type InboxPage = z.infer<typeof inboxPage>;
