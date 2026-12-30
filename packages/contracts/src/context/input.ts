import { workspaceLabelIds } from "../labels.ts";
import { recordTypesWith } from "../records/registry.ts";
import { createTaskFields } from "../tasks/input.ts";
import { workspaceInput } from "../workspace.ts";
import { z } from "zod";

export const contextEntity = workspaceInput.extend({ entityId: z.uuid() });
export const contextRecordLink = contextEntity.extend({ otherEntityId: z.uuid() });
export type RecordLinkInput = z.output<typeof contextRecordLink>;
/** Follows (true) or unfollows (false) a record's discussion until the person changes it again. */
export const contextFollow = contextEntity.extend({ following: z.boolean() });
export const discussionTarget = z.object({
  kind: z.enum(["conversation", "thread"]),
  conversationId: z.uuid().nullable(),
  threadId: z.uuid().nullable(),
  unavailable: z.boolean(),
});
export type DiscussionTarget = z.output<typeof discussionTarget>;
export const contextMessage = workspaceInput.extend({ messageId: z.uuid() });
export const contextMessagePageLimit = 50;
export const contextMessagePage = workspaceInput.extend({
  messageIds: z.array(z.uuid()).max(contextMessagePageLimit),
});
export const contextTarget = contextMessage.extend({ conversationId: z.uuid() });
export const contextTargetsLimit = 50;
export const contextTargets = workspaceInput.extend({
  targets: z
    .array(z.object({ conversationId: z.uuid(), messageId: z.uuid() }))
    .max(contextTargetsLimit),
});
export const contextLink = contextMessage.extend({ entityId: z.uuid() });
/** Records that people link, reference from messages, and show in context views. */
export const contextEntityTypes = recordTypesWith("context", true);
export type ContextEntityType = (typeof contextEntityTypes)[number];
/**
 * The groups of a record's related context: structural records (such as a task's project), linked
 * records (`entity_links`), and messages that reference or discuss it.
 */
const relatedGroups = ["structure", "links", "messages"] as const;
export type RelatedGroup = (typeof relatedGroups)[number];
/** GET /context/related: one page of each group, or the next page of one group. */
export const contextRelated = contextEntity
  .extend({
    group: z.enum(relatedGroups).optional(),
    fieldId: z.uuid().optional(),
    cursor: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
  })
  .refine((input) => !input.cursor || input.group, {
    message: "A cursor pages one group: name the group.",
    path: ["cursor"],
  })
  .refine((input) => !input.fieldId || !input.group || input.group === "structure", {
    message: "fieldId filters structure: use group structure.",
    path: ["fieldId"],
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
export const searchLabelIds = workspaceLabelIds.min(1).optional();
export const contextSearch = workspaceInput
  .extend({
    query: z.string().max(200).optional(),
    labelIds: searchLabelIds,
    kind: z.enum(contextSearchKinds).optional(),
    after: z.uuid().optional(),
    limit: z.number().int().min(1).max(100).optional(),
    conversationId: z.uuid().optional(),
    picker: z.object({ threadId: z.uuid().optional() }).optional(),
    editable: z.boolean().optional(),
    accessRootId: z.uuid().optional(),
    relatedToEntityId: z.uuid().optional(),
    kinds: z
      .array(contextSearchBatchKind)
      .min(1)
      .max(contextSearchBatchKind.options.length)
      .refine((kinds) => new Set(kinds).size === kinds.length, "Each kind can appear once.")
      .optional(),
  })
  .refine(({ query, labelIds }) => query !== undefined || !!labelIds, "Supply query or labelIds.")
  .refine(
    ({ picker, conversationId, after, kind, kinds }) =>
      !picker ||
      (!!conversationId && !after && (!!kinds || kind === "channel" || kind === "thread")),
    {
      message: "Reference suggestions require a conversation and an unpaged picker search.",
      path: ["picker"],
    },
  )
  .refine((input) => !input.kinds || (input.kind === undefined && input.after === undefined), {
    message: "Search several kinds without a kind or a cursor.",
    path: ["kinds"],
  })
  .refine(
    ({ accessRootId, editable, kind, kinds }) =>
      !accessRootId ||
      (editable && (kind === "file_folder" || (kinds?.length === 1 && kinds[0] === "file_folder"))),
    { message: "Use an access root only to find editable folders.", path: ["accessRootId"] },
  );
/** POST /context/record-labels: names for record IDs, such as those a proposal's input names. */
export const contextRecordLabels = workspaceInput.extend({
  ids: z.array(z.uuid()).min(1).max(50),
});
const recordLabelTypes = [
  ...contextEntityTypes,
  "conversation",
  "message",
  "actor",
  "task_link",
  "contact_detail",
  "label",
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
  useSourceThreadAsDiscussion: z.boolean().optional(),
});
