import { entityTypes, recordTypesWith } from "../records/registry.ts";
import { createTaskFields } from "../tasks/input.ts";
import { organizationId } from "../workspace.ts";
import { z } from "zod";

export const contextWorkspace = z.object({ organizationId });
export const contextEntity = contextWorkspace.extend({ entityId: z.uuid() });
/** Follows (true) or unfollows (false) a record's discussion until the person changes it again. */
export const contextFollow = contextEntity.extend({ following: z.boolean() });
export const contextResponsible = contextWorkspace
  .extend({
    entityType: z.enum(entityTypes).optional(),
    after: z.uuid().optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .refine((input) => !input.after || input.entityType, {
    message: "Name entityType to page one group.",
    path: ["entityType"],
  });
export const contextMessage = contextWorkspace.extend({ messageId: z.uuid() });
export const contextMessagePageLimit = 50;
export const contextMessagePage = contextWorkspace.extend({
  messageIds: z.array(z.uuid()).max(contextMessagePageLimit),
});
export const contextTarget = contextMessage.extend({ conversationId: z.uuid() });
export const contextTargetsLimit = 50;
export const contextTargets = contextWorkspace.extend({
  targets: z
    .array(z.object({ conversationId: z.uuid(), messageId: z.uuid() }))
    .max(contextTargetsLimit),
});
export const contextLink = contextMessage.extend({ entityId: z.uuid() });
/** Records that people link to messages and reference from them. */
export const contextEntityTypes = recordTypesWith("context", "link");
export type ContextEntityType = (typeof contextEntityTypes)[number];
/**
 * Records that context views show as related, such as an interaction's linked records. A type with
 * `context: "target"` is shown but cannot be linked by hand or referenced from a message.
 */
export const contextTargetTypes = recordTypesWith("context", "link", "target");
export type ContextTargetType = (typeof contextTargetTypes)[number];
/**
 * The groups of a record's related context: structural records (such as a task's project), linked
 * records (`entity_links`), and messages that reference or discuss it.
 */
export const relatedGroups = ["structure", "links", "messages"] as const;
export type RelatedGroup = (typeof relatedGroups)[number];
/** GET /context/related: one page of each group, or the next page of one group. */
export const contextRelated = contextEntity
  .extend({
    group: z.enum(relatedGroups).optional(),
    cursor: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
  })
  .refine((input) => !input.cursor || input.group, {
    message: "A cursor pages one group: name the group.",
    path: ["cursor"],
  });
export const contextSearchKinds = [
  "all",
  ...recordTypesWith("search", true),
  "message",
  "conversation",
  "person",
  "agent",
  "channel",
  "thread",
] as const;
export type ContextSearchKind = (typeof contextSearchKinds)[number];
const contextSearchBatchKind = z.enum(contextSearchKinds).exclude(["all", "channel", "thread"]);
export type ContextSearchBatchKind = z.infer<typeof contextSearchBatchKind>;
export const contextSearch = contextWorkspace
  .extend({
    query: z.string().max(200),
    kind: z.enum(contextSearchKinds).optional(),
    after: z.uuid().optional(),
    limit: z.number().int().min(1).max(100).optional(),
    conversationId: z.uuid().optional(),
    editable: z.boolean().optional(),
    relatedToEntityId: z.uuid().optional(),
    kinds: z
      .array(contextSearchBatchKind)
      .min(1)
      .max(contextSearchBatchKind.options.length)
      .refine((kinds) => new Set(kinds).size === kinds.length, "Each kind can appear once.")
      .optional(),
  })
  .refine((input) => !input.kinds || (input.kind === undefined && input.after === undefined), {
    message: "Search several kinds without a kind or a cursor.",
    path: ["kinds"],
  });
/** POST /context/record-labels: names for record IDs, such as those a proposal's input names. */
export const contextRecordLabels = contextWorkspace.extend({
  ids: z.array(z.uuid()).min(1).max(50),
});
export const recordLabelTypes = [
  ...contextTargetTypes,
  "conversation",
  "message",
  "actor",
  "pipeline_stage",
  "task_link",
  "contact_detail",
] as const;
export type RecordLabelType = (typeof recordLabelTypes)[number];
/**
 * A record the reader can open. location is a child record's container, such as a task's project;
 * conversationId is a message's.
 */
export interface RecordLabel {
  id: string;
  type: RecordLabelType;
  title: string;
  location: string | null;
  conversationId: string | null;
}
export const contextSourceTask = contextMessage.extend({
  requestId: z.uuid(),
  projectEntityId: z.uuid(),
  ...createTaskFields.shape,
});
export const contextNotification = contextWorkspace.extend({ id: z.uuid() });
export const contextNotificationPage = contextWorkspace.extend({
  after: z.uuid().optional(),
  filter: z.enum(["all", "unread"]).default("all"),
  limit: z.coerce.number().int().min(1).max(20).default(20),
});
