import {
  createdRecordIds,
  fieldValues,
  mcpTools,
  type ServerToolName,
  type ToolDefinition,
  type ToolTarget,
} from "@substrate/contracts/agent-tools/tools";
import { contextEntityTypes } from "@substrate/contracts/context/input";
import type { JsonValue } from "@substrate/contracts/json";
import type { EntityType } from "@substrate/contracts/records";

import { requireActiveFields } from "../../../core/objects/availability";
import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { AccessDeniedError } from "../../../errors";
import { step, failWork } from "../../agent-work/workflow";
import { loadConversation, requireMessage } from "../../messaging/access";
import { requireChannelRename } from "../../messaging/conversations/channel-names";
import { requireWatchTypes } from "../agent-work/agent-work";
import { requireScalarFields } from "../record-extensions";
import { requireTableRowReplay } from "../tables/replay";
import { Effect } from "effect";

const requireViewedRecords = Effect.fn("requireViewedRecords")(function* (
  ctx: RepositoryContext,
  viewed: Map<string, EntityType>,
  ids: string[],
  type?: EntityType | readonly EntityType[],
) {
  if (!ids.length) return;
  const types = type === undefined ? undefined : [type].flat();
  const unchecked = ids.filter((id) => {
    const actual = viewed.get(id);
    return !actual || (types && !types.includes(actual));
  });
  if (!unchecked.length) return;
  const accesses = yield* step(() => ctx.requireAccessAll(unchecked, "view", { type }));
  for (const { entity } of accesses) viewed.set(entity.entityId, entity.entityType);
});

/** A message the call names must be readable, not deleted, and in the caller's organization. */
const requireMessages = Effect.fn("requireMessages")(function* (
  ctx: RepositoryContext,
  identity: SessionIdentity,
  ids: string[],
) {
  for (const id of ids) {
    const { conversation, message } = yield* step(() => requireMessage(ctx.db, identity, id));
    if (message.deletedAt || conversation.organizationId !== identity.organizationId)
      return yield* failWork(new AccessDeniedError());
  }
});

const requireTarget = Effect.fn("requireTarget")(function* (
  ctx: RepositoryContext,
  identity: SessionIdentity,
  target: ToolTarget,
  input: JsonValue,
  viewed?: Map<string, EntityType>,
) {
  const ids = fieldValues(input, target.field);
  if (target.access === "message") yield* requireMessages(ctx, identity, ids);
  else if (target.access === "channel_owner")
    for (const id of ids) yield* step(() => requireChannelRename(ctx, identity, id));
  else if (target.access === "conversation")
    for (const id of ids) yield* step(() => loadConversation(ctx.db, identity, id));
  else if (viewed) yield* requireViewedRecords(ctx, viewed, ids, target.type);
  else if (ids.length)
    yield* step(() => ctx.requireAccessAll(ids, target.access, { type: target.type }));
});

const linkedReplayTargets: readonly ToolTarget[] = [
  { field: "linked.messages[].id", access: "message" },
  { field: "linked.messages[].threadId", access: "message" },
  { field: "linked.records[].id", access: "view", type: contextEntityTypes },
];
const taskReplayTargets: readonly ToolTarget[] = [
  ...linkedReplayTargets,
  // Source attachments use this message's access; task attachments use the task's access.
  { field: "source.id", access: "message" },
  { field: "source.threadId", access: "message" },
  { field: "parent.id", access: "view", type: "task" },
  { field: "links[].task.id", access: "view", type: "task" },
  { field: "links[].task.project.id", access: "view", type: "project" },
  { field: "discussionConversationId", access: "conversation" },
  { field: "discussion.conversationId", access: "conversation" },
  { field: "discussion.threadId", access: "message" },
];

/** These write results contain references filtered by the original reader's access. */
const batchReplayTargets: Partial<Record<ServerToolName, readonly ToolTarget[]>> = {
  create_tasks: taskReplayTargets,
  update_tasks: taskReplayTargets,
  create_projects: linkedReplayTargets,
  update_projects: linkedReplayTargets,
  create_contacts: [
    { field: "record.affiliations[].company.entityId", access: "view", type: "company" },
  ],
};

/**
 * Checks the access that a tool's declared targets need before its call waits for the owner.
 * Rules that the metadata cannot state stay with the proposal.
 */
export const requireProposalTargets = Effect.fn("requireProposalTargets")(function* (
  ctx: RepositoryContext,
  identity: SessionIdentity,
  tool: ServerToolName,
  input: JsonValue,
) {
  const definition: ToolDefinition = mcpTools[tool];
  for (const target of definition.targets ?? []) yield* requireTarget(ctx, identity, target, input);
});

/** A pending receipt has no output records. Its input can still name a disabled app. */
export async function requirePendingRecordAccess(
  ctx: RepositoryContext,
  tool: ServerToolName,
  input: JsonValue,
) {
  const definition: ToolDefinition = mcpTools[tool];
  const ids = (definition.targets ?? []).flatMap((target) =>
    "type" in target ? fieldValues(input, target.field) : [],
  );
  if (ids.length) await ctx.requireAccessAll(ids, "view");
  await requireScalarFields(ctx, tool, input);
  if (tool === "create_subscriptions")
    for (const watch of mcpTools.create_subscriptions.input.parse(input).records)
      await requireWatchTypes(ctx, watch.recordTypes);
}

/**
 * Checks that the agent can still read what a stored call named before the call returns its
 * stored output again: the input's targets, the record the call created, and the records the
 * output shows, including nested details filtered for the original reader. Channel rename targets
 * also require current ownership.
 */
export const requireReplayTargets = Effect.fn("requireReplayTargets")(function* (
  ctx: RepositoryContext,
  identity: SessionIdentity,
  tool: ServerToolName,
  input: JsonValue,
  output: JsonValue,
) {
  const definition: ToolDefinition = mcpTools[tool];
  // Only this receipt's read checks can share a result. A later replay reauthorizes every ID.
  const viewed = new Map<string, EntityType>();
  for (const target of definition.targets ?? [])
    if (target.replay !== false) yield* requireTarget(ctx, identity, target, input, viewed);
  const { creates } = definition;
  if (creates)
    yield* requireViewedRecords(ctx, viewed, createdRecordIds(output, creates), creates.type);
  for (const shown of definition.shows ?? [])
    yield* requireViewedRecords(ctx, viewed, fieldValues(output, shown.field), shown.type);
  if (tool === "update_custom_rows") yield* step(() => requireTableRowReplay(ctx, output));
  if (tool === "create_subscriptions" || tool === "update_subscriptions") {
    // Updates can omit the scope, and a container watch can show a different record than its input.
    for (const { record, recordTypes, conversation, threadId, destination } of mcpTools[
      tool
    ].output.parse(output).records) {
      yield* step(() => requireWatchTypes(ctx, recordTypes));
      if (record) yield* requireViewedRecords(ctx, viewed, [record.recordId], record.type);
      if (conversation)
        yield* step(() => loadConversation(ctx.db, identity, conversation.conversationId));
      if (threadId) yield* requireMessages(ctx, identity, [threadId]);
      if (destination) {
        yield* step(() => loadConversation(ctx.db, identity, destination.conversationId));
        if (destination.threadId) yield* requireMessages(ctx, identity, [destination.threadId]);
      }
    }
  }
  for (const target of batchReplayTargets[tool] ?? [])
    yield* requireTarget(
      ctx,
      identity,
      { ...target, field: `records[].detail.${target.field}` },
      output,
      viewed,
    );
  // Receipts predate the current projections. Never return a retired value from a saved result.
  const task = tool === "create_tasks" || tool === "update_tasks";
  if (task || tool === "create_projects" || tool === "update_projects") {
    const stored = (id: string, fallback = "") =>
      fieldValues(output, `records[].detail.${id}`).find((value) => value !== fallback);
    yield* step(() =>
      requireActiveFields(ctx, task ? "task" : "project", {
        description: stored("description"),
        priority: task ? stored("priority", "none") : undefined,
        dueDate: task ? stored("dueDate") : undefined,
      }),
    );
  }
  const contactBatch = tool === "create_contacts" || tool === "update_contacts";
  const companyBatch = tool === "create_companies" || tool === "update_companies";
  if (contactBatch || companyBatch) {
    const record = "records[].detail.record";
    const stored = (path: string) => fieldValues(output, `${record}.${path}`).find(Boolean);
    if (!companyBatch)
      yield* step(() =>
        requireActiveFields(ctx, "contact", { notes: stored("notes") ?? stored("profile.notes") }),
      );
    const prefix = companyBatch ? "" : "affiliations[].company.";
    yield* step(() =>
      requireActiveFields(ctx, "company", {
        website: stored(`${prefix}website`),
        domain: stored(`${prefix}domain`),
        summary: stored(`${prefix}summary`),
      }),
    );
  }
});
