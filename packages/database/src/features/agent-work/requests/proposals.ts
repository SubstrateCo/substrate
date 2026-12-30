import {
  createdRecordIds,
  fieldValues,
  mcpCall,
  mcpTools,
  retiredToolHint,
  toolApps,
  type McpInput,
  type ServerToolName,
  type ToolDefinition,
} from "@substrate/contracts/agent-tools/tools";
import {
  canonicalJson,
  parseSessionKey,
  proposalAction,
  proposalTargetBasis,
  staleProposalError,
  type ProposalAction,
  type ProposalOutcome,
  type ProposalTargetBasis,
} from "@substrate/contracts/agent-work";
import { isOptionalApp } from "@substrate/contracts/apps";
import type { EntityType } from "@substrate/contracts/records";

import { actors } from "../../../core/actors/schema";
import { userAgents } from "../../../core/actors/user-agents.schema";
import { requireAppsEnabled } from "../../../core/apps/access";
import { entities } from "../../../core/entities/schema";
import { entityGrants } from "../../../core/permissions/schema";
import { entityReaders } from "../../../core/permissions/visibility";
import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { messageReferences } from "../../../core/text/references";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { resolveAgentAttachments } from "../../files/agent-attachments";
import { editableSubscription, requireWatchTypes } from "../../mcp/agent-work/agent-work";
import { requireProposalTargets } from "../../mcp/execution/targets";
import { serverToolHandlers } from "../../mcp/handlers";
import { fixedReplyTarget } from "../../mcp/messaging/publishing";
import { requireScalarFields } from "../../mcp/record-extensions";
import { requireDeletableRecords } from "../../mcp/records/records";
import { planTableConfiguration } from "../../mcp/tables/configuration";
import { requireMessage } from "../../messaging/access";
import { checkAttachmentRemoval } from "../../messaging/messages/editing/attachment-removal";
import { checkMessageMove } from "../../messaging/messages/editing/message-moves";
import { messagingConversations, messagingMessages } from "../../messaging/schema";
import { planAgentObjectConfiguration } from "../../objects/variants/agent-configuration";
import { tablesRepository } from "../../tables/repository";
import { liveParent } from "../admission/activity";
import { currentTaskScope } from "../admission/task-scope";
import { requirePlace } from "../place";
import { agentSessions } from "../queue/sessions.schema";
import { agentSubscriptions } from "../subscriptions/subscriptions.schema";
import { agentTurnSourceMessages, agentTurns } from "../turns/turns.schema";
import { step, failWork, type WorkFailure } from "../workflow";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { Effect } from "effect";
import { z } from "zod";

type Agent = Parameters<typeof serverToolHandlers>[2];
type Receipt = Extract<ProposalOutcome, { status: "executed" }>["receipt"];
type ActionInput = ProposalAction["input"];

const serverToolName = mcpCall.shape.tool;
const quotedUuid = /"([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})"/gi;

const privateProposals: ReadonlySet<ServerToolName> = new Set([
  "attach_files",
  "share_records",
  "create_subscriptions",
  "update_subscriptions",
  "delete_subscriptions",
]);

function proposableTool(tool: string): ServerToolName | null {
  const parsed = serverToolName.safeParse(tool);
  if (!parsed.success) return null;
  const name = parsed.data;
  if (privateProposals.has(name)) return name;
  const definition: ToolDefinition = mcpTools[name];
  return !definition.readOnly && !definition.ownWork ? name : null;
}

export function proposalInput(input: McpInput<ServerToolName>): ActionInput {
  const { requestId: _, ...rest } = proposalAction.shape.input.parse(
    JSON.parse(JSON.stringify(input)),
  );
  return rest;
}

function parseInput(tool: ServerToolName, input: ActionInput, requestId: string) {
  const schema: ToolDefinition["input"] = mcpTools[tool].input;
  const keyed = schema.safeParse({ ...input, requestId });
  const parsed = keyed.success ? keyed.data : schema.parse(input);
  // SAFETY: the schema is the registry entry for `tool`, so it produces McpInput<typeof tool>.
  return parsed as McpInput<ServerToolName>;
}

function namedUuids(input: ActionInput) {
  return new Set([...canonicalJson(input).matchAll(quotedUuid)].map(([, id]) => id!.toLowerCase()));
}

const namedTargets = Effect.fn("namedTargets")(function* (
  ctx: RepositoryContext,
  identity: SessionIdentity,
  ids: ReadonlySet<string>,
  recordTargetIds: ReadonlySet<string>,
): Effect.fn.Return<ProposalTargetBasis, WorkFailure> {
  const basis: ProposalTargetBasis = { entities: {}, conversations: {} };
  const rest = new Set(ids);
  if (!rest.size) return basis;
  const named = yield* step(() =>
    ctx.db
      .select({
        entityId: entities.entityId,
        organizationId: entities.organizationId,
        entityType: entities.entityType,
      })
      .from(entities)
      .where(inArray(entities.entityId, [...rest])),
  );
  const records = named.filter(
    (entity) => entity.entityType !== "channel" || recordTargetIds.has(entity.entityId),
  );
  const recordIds: string[] = [];
  const actorIds: string[] = [];
  for (const entity of records) {
    if (entity.organizationId !== ctx.scope.organizationId)
      return yield* failWork(new AccessDeniedError());
    if (entity.entityType === "actor") actorIds.push(entity.entityId);
    else recordIds.push(entity.entityId);
    rest.delete(entity.entityId);
  }
  if (actorIds.length) yield* step(() => ctx.requireActiveActors(actorIds));
  if (recordIds.length) {
    const accesses = yield* step(() => ctx.requireAccessAll(recordIds, "view"));
    for (const { entity } of accesses)
      basis.entities[entity.entityId] = entity.updatedAt.toISOString();
  }
  if (!rest.size) return basis;
  const conversations = yield* step(() =>
    ctx.db
      .select({
        id: messagingConversations.id,
        kind: messagingConversations.kind,
        private: messagingConversations.private,
        version: messagingConversations.version,
      })
      .from(messagingConversations)
      .where(inArray(messagingConversations.id, [...rest])),
  );
  for (const { id, ...audience } of conversations) {
    yield* step(() => requirePlace(ctx.db, identity, { conversationId: id }));
    basis.conversations[id] = audience;
    rest.delete(id);
  }
  if (!rest.size) return basis;
  const messages = yield* step(() =>
    ctx.db
      .select({ id: messagingMessages.id })
      .from(messagingMessages)
      .where(inArray(messagingMessages.id, [...rest])),
  );
  for (const { id } of messages) {
    const { conversation, message } = yield* step(() => requireMessage(ctx.db, identity, id));
    if (conversation.organizationId !== identity.organizationId || message.deletedAt)
      return yield* failWork(new AccessDeniedError());
    (basis.messages ??= {})[id] = message.threadId;
    (basis.messageConversations ??= {})[id] = conversation.id;
    (basis.messageEdits ??= {})[id] = message.editedAt?.toISOString() ?? null;
    basis.conversations[conversation.id] = {
      kind: conversation.kind,
      private: conversation.private,
      version: conversation.version,
    };
  }
  return basis;
});

const precheck = Effect.fn("precheck")(function* (
  ctx: RepositoryContext,
  identity: SessionIdentity,
  tool: ServerToolName,
  input: ActionInput,
) {
  const requestId = crypto.randomUUID();
  const parsed = parseInput(tool, input, requestId);
  yield* step(() => requireScalarFields(ctx, tool, parsed));
  if (tool === "publish_object_configuration")
    yield* step(() =>
      planAgentObjectConfiguration(
        ctx,
        mcpTools.publish_object_configuration.input.parse({ ...input, requestId }),
      ),
    );
  if (tool === "update_custom_tables")
    yield* step(() =>
      planTableConfiguration(
        ctx,
        mcpTools.update_custom_tables.input.parse({ ...input, requestId }),
      ),
    );
  if (tool === "create_subscriptions") {
    for (const watch of mcpTools.create_subscriptions.input.parse({ ...input, requestId })
      .records) {
      yield* step(() => requireWatchTypes(ctx, watch.recordTypes));
      if (watch.stopOnCompletion) {
        if (
          watch.scope !== "record" ||
          !watch.recordId ||
          watch.events?.includes("progress") === false
        )
          return yield* failWork(
            new ValidationError("Choose one task and include progress events."),
          );
        const { recordId } = watch;
        const { entity } = yield* step(() => ctx.requireAccess(recordId, "view"));
        if (entity.entityType !== "task")
          return yield* failWork(new ValidationError("Only a task watch can stop on completion."));
      }
    }
  }
  if (tool === "delete_records") {
    const batch = mcpTools.delete_records.input.parse({ ...input, requestId });
    yield* step(() => requireDeletableRecords(ctx, batch.recordType, batch.recordIds));
  }
  const definition: ToolDefinition = mcpTools[tool];
  if (definition.approval === "owner" || privateProposals.has(tool))
    yield* requireProposalTargets(ctx, identity, tool, parsed);
  if (tool === "reply") {
    const reply = mcpTools.reply.input.parse({ ...input, requestId });
    if (!reply.to)
      return yield* failWork(
        new ValidationError("Reply to the turn's own place without approval."),
      );
    if (reply.attachments?.length || !reply.body.trim())
      return yield* failWork(new ValidationError("Propose a text message without attachments."));
    if (reply.ask)
      return yield* failWork(
        new ValidationError("Background work cannot ask your owner. Reply without ask."),
      );
    messageReferences(reply.body);
    const fixed = yield* step(() => fixedReplyTarget(ctx, identity, reply));
    const newDiscussion = !fixed && reply.to.recordId && !reply.to.threadId;
    if (newDiscussion && !reply.topLevel)
      return yield* failWork(
        new ValidationError(
          "This record has no fixed source thread. Set topLevel: true to start a note in its discussion.",
        ),
      );
    const destination = fixed ?? reply.to;
    yield* step(() => requirePlace(ctx.db, identity, destination));
    return fixed;
  } else if (tool === "remove_message_attachments") {
    const value = mcpTools.remove_message_attachments.input.parse({ ...input, requestId });
    yield* step(() => checkAttachmentRemoval(ctx, identity, value.attachments));
  } else if (tool === "move_messages") {
    yield* step(() =>
      checkMessageMove(ctx, identity, mcpTools.move_messages.input.parse({ ...input, requestId })),
    );
  } else if (tool === "delete_custom_rows") {
    const value = mcpTools.delete_custom_rows.input.parse({ ...input, requestId });
    yield* step(() =>
      tablesRepository(ctx).requireRows(
        value.tableId,
        value.updates.map((mutation) => mutation.rowId),
      ),
    );
  }
});
export const checkProposalAccess = Effect.fn("checkProposalAccess")(function* (
  ctx: RepositoryContext,
  identity: SessionIdentity,
  action: ProposalAction,
  sessionKey: string | null,
  turnId: string | null,
): Effect.fn.Return<ProposalTargetBasis, WorkFailure> {
  const tool = proposableTool(action.tool);
  if (!tool)
    return yield* failWork(
      new ValidationError(retiredToolHint(action.tool) ?? "This tool cannot wait for approval."),
    );
  if (Object.hasOwn(action.input, "requestId"))
    return yield* failWork(new ValidationError("Invalid proposal."));
  yield* step(() => requireAppsEnabled(ctx, toolApps(tool).filter(isOptionalApp)));
  const fixed = yield* precheck(ctx, identity, tool, action.input);
  const definition: ToolDefinition = mcpTools[tool];
  const recordTargetIds = new Set(
    (definition.targets ?? []).flatMap((target) =>
      "type" in target ? fieldValues(action.input, target.field).map((id) => id.toLowerCase()) : [],
    ),
  );
  const ids = namedUuids(action.input);
  // A record-only reply also binds the channel audience and root at proposal time.
  if (fixed) {
    ids.add(fixed.conversationId);
    ids.add(fixed.threadId);
  }
  const session = sessionKey ? parseSessionKey(sessionKey) : null;
  if (tool === "create_subscriptions") {
    const { records } = mcpTools.create_subscriptions.input.parse({
      ...action.input,
      requestId: crypto.randomUUID(),
    });
    if (session?.kind !== "dm" || records.some((watch) => watch.destination !== undefined))
      return yield* failWork(new AccessDeniedError());
  }
  if (session?.kind === "task") ids.add(session.id);
  const [source] = turnId
    ? yield* step(() =>
        ctx.db
          .select({ id: agentTurnSourceMessages.messageId })
          .from(agentTurnSourceMessages)
          .where(
            and(
              eq(agentTurnSourceMessages.turnId, turnId),
              eq(agentTurnSourceMessages.organizationId, identity.organizationId),
            ),
          )
          .orderBy(desc(agentTurnSourceMessages.messageId))
          .limit(1),
      )
    : [];
  if (source) ids.add(source.id);
  const basis = yield* namedTargets(ctx, identity, ids, recordTargetIds);
  if (tool === "share_records") {
    const input = mcpTools.share_records.input.parse({
      ...action.input,
      requestId: crypto.randomUUID(),
    });
    if (session?.kind !== "dm") return yield* failWork(new AccessDeniedError());
    const shares = input.updates ?? [
      { recordId: input.recordId!, actorId: input.actorId!, level: input.level },
    ];
    if (shares.some(({ level }) => !level || level === "owner"))
      return yield* failWork(new AccessDeniedError());
    const recipients = new Set(shares.map(({ actorId }) => actorId.toLowerCase()));
    const people = yield* step(() =>
      ctx.db
        .select({ id: actors.entityId })
        .from(actors)
        .where(
          and(
            eq(actors.organizationId, identity.organizationId),
            inArray(actors.entityId, [...recipients]),
            eq(actors.type, "human"),
            isNull(actors.disabledAt),
          ),
        ),
    );
    if (people.length !== recipients.size) return yield* failWork(new AccessDeniedError());
    const records = new Set(shares.map(({ recordId }) => recordId.toLowerCase()));
    const grants = yield* step(() =>
      ctx.db
        .select({
          recordId: entityGrants.entityId,
          actorId: entityGrants.actorEntityId,
          level: entityGrants.level,
        })
        .from(entityGrants)
        .where(
          and(
            eq(entityGrants.organizationId, identity.organizationId),
            inArray(entityGrants.entityId, [...records]),
          ),
        ),
    );
    const byRecord: Record<string, Record<string, string>> = {};
    for (const grant of grants) (byRecord[grant.recordId] ??= {})[grant.actorId] = grant.level;
    const snapshots: Record<string, string> = {};
    for (const { recordId, actorId } of shares) {
      const snapshot = byRecord[recordId.toLowerCase()] ?? {};
      if (snapshot[actorId.toLowerCase()] === "owner")
        return yield* failWork(new AccessDeniedError());
      // Keep the existing basis shape: batch entries bind a full grant map per record.
      if (input.updates) snapshots[recordId] ??= canonicalJson(snapshot);
      else basis.shareGrants = snapshot;
    }
    if (input.updates) basis.shareGrants = snapshots;
  }
  if (tool === "update_subscriptions" || tool === "delete_subscriptions") {
    const updates =
      tool === "update_subscriptions"
        ? mcpTools.update_subscriptions.input.parse({
            ...action.input,
            requestId: crypto.randomUUID(),
          }).updates
        : [];
    const ids =
      tool === "delete_subscriptions"
        ? mcpTools.delete_subscriptions.input.parse({
            ...action.input,
            requestId: crypto.randomUUID(),
          }).recordIds
        : updates.map((update) => update.recordId);
    const retargetOrResume = updates.some(
      ({ changes }) =>
        changes.threadId !== undefined ||
        changes.destination !== undefined ||
        changes.paused === false,
    );
    if (!turnId || session?.kind !== "dm" || retargetOrResume)
      return yield* failWork(new AccessDeniedError());
    const [turn] = yield* step(() =>
      ctx.db
        .select({ agent: agentTurns.userAgentId })
        .from(agentTurns)
        .where(
          and(
            eq(agentTurns.id, turnId),
            eq(agentTurns.agentActorEntityId, ctx.scope.actorEntityId),
          ),
        ),
    );
    if (!turn) return yield* failWork(new AccessDeniedError());
    if (new Set(ids).size !== ids.length)
      return yield* failWork(new ValidationError("Supply each subscription only once."));
    basis.watchRevisions = {};
    for (const id of ids) {
      const watch = yield* step(() => editableSubscription(ctx, identity, turn.agent, id));
      if (watch.destinationConversationId !== session.id || watch.automaticSlot !== null)
        return yield* failWork(new AccessDeniedError());
      basis.watchRevisions[id] = watch.revision;
    }
  }
  if (tool === "attach_files") {
    const input = mcpTools.attach_files.input.parse({
      ...action.input,
      requestId: crypto.randomUUID(),
    });
    if (session?.kind !== "dm") return yield* failWork(new AccessDeniedError());
    const attachments = input.records ?? [{ recordId: input.recordId!, file: input.file! }];
    basis.attachmentReaders = [];
    for (const { recordId, file } of attachments) {
      if (file.type !== "uploaded_file") return yield* failWork(new AccessDeniedError());
      yield* step(() => resolveAgentAttachments(ctx, identity, [file]));
      const readers = yield* step(() =>
        ctx.db
          .select({ id: entities.entityId })
          .from(entities)
          .where(sql`${entities.entityId} in (${entityReaders(identity.organizationId, recordId)})`)
          .orderBy(entities.entityId),
      );
      basis.attachmentReaders.push(
        // Record IDs delimit each audience; readers are actor IDs.
        ...(input.records ? [recordId] : []),
        ...readers.map((row) => row.id),
      );
    }
  }
  if (source) basis.sourceMessageId = source.id;
  return basis;
});

const bindBatch = Effect.fn("bindBatch")(function* (expected: number, write: Promise<unknown[]>) {
  if ((yield* step(() => write)).length !== expected)
    return yield* failWork(new ConflictError(staleProposalError));
});

const bindTargets = Effect.fn("bindTargets")(function* (
  ctx: RepositoryContext,
  basis: ProposalTargetBasis,
) {
  // Keep table and input order stable across overlapping approvals. PostgreSQL chooses the join plan.
  const records = Object.keys(basis.entities)
    .sort()
    .map((id) => sql`(${id}::uuid, ${basis.entities[id]}::timestamptz)`);
  if (records.length)
    yield* bindBatch(
      records.length,
      ctx.db
        .update(entities)
        .set({ updatedAt: sql`${entities.updatedAt}` })
        .from(sql`(values ${sql.join(records, sql`, `)}) as target(record_id, stamp)`)
        .where(
          and(
            eq(entities.organizationId, ctx.scope.organizationId),
            eq(entities.entityId, sql`target.record_id`),
            // The basis keeps milliseconds, as JavaScript dates do.
            sql`date_trunc('milliseconds', ${entities.updatedAt}) = target.stamp`,
          ),
        )
        .returning({ entityId: entities.entityId }),
    );
  const audiences = Object.keys(basis.conversations)
    .sort()
    .map((id) => {
      const audience = basis.conversations[id]!;
      return sql`(${id}::uuid, ${audience.kind}::text, ${audience.private}::boolean, ${audience.version}::integer)`;
    });
  if (audiences.length)
    yield* bindBatch(
      audiences.length,
      ctx.db
        .update(messagingConversations)
        .set({ version: sql`${messagingConversations.version}` })
        .from(
          sql`(values ${sql.join(audiences, sql`, `)}) as target(conversation_id, kind, private, version)`,
        )
        .where(
          and(
            eq(messagingConversations.id, sql`target.conversation_id`),
            eq(messagingConversations.kind, sql`target.kind`),
            eq(messagingConversations.private, sql`target.private`),
            eq(messagingConversations.version, sql`target.version`),
          ),
        )
        .returning({ id: messagingConversations.id }),
    );
  const threads = basis.messages ?? {};
  const messages = Object.keys(threads)
    .sort()
    .map(
      (id) => sql`(${id}::uuid, ${threads[id]}::uuid,
        ${basis.messageConversations?.[id] ?? null}::uuid, ${basis.messageEdits?.[id] ?? null}::timestamptz)`,
    );
  if (messages.length)
    yield* bindBatch(
      messages.length,
      ctx.db
        .update(messagingMessages)
        .set({ threadId: sql`${messagingMessages.threadId}` })
        .from(
          sql`(values ${sql.join(messages, sql`, `)}) as target(message_id, thread_id, conversation_id, edited_at)`,
        )
        .where(
          and(
            eq(messagingMessages.id, sql`target.message_id`),
            isNull(messagingMessages.deletedAt),
            sql`date_trunc('milliseconds', ${messagingMessages.editedAt}) is not distinct from target.edited_at`,
            sql`${messagingMessages.threadId} is not distinct from target.thread_id`,
            sql`(target.conversation_id is null or ${messagingMessages.conversationId} = target.conversation_id)`,
          ),
        )
        .returning({ id: messagingMessages.id }),
    );
});

const deletedResult = z.object({ deleted: z.literal(true) });

/** The record of a receipt. A deleted record that is gone takes the tool's declared type. */
const recordReceipt = Effect.fn("recordReceipt")(function* (
  ctx: RepositoryContext,
  entityId: string,
  declared: EntityType | readonly EntityType[] | undefined,
  deleted: boolean,
): Effect.fn.Return<Receipt | undefined, WorkFailure> {
  const [record] = yield* step(() =>
    ctx.db
      .select({ entityType: entities.entityType })
      .from(entities)
      .where(
        and(eq(entities.organizationId, ctx.scope.organizationId), eq(entities.entityId, entityId)),
      ),
  );
  const types = declared === undefined ? [] : [declared].flat();
  const entityType = record?.entityType ?? (deleted && types.length === 1 ? types[0] : undefined);
  if (!entityType) return undefined;
  return deleted
    ? { kind: "record", entityType, entityId, deleted: true }
    : { kind: "record", entityType, entityId };
});

/**
 * Names what an approved call did: the message it published, the record it created, or the
 * first record its input names, which it changed or deleted.
 */
const receiptFor = Effect.fn("receiptFor")(function* (
  ctx: RepositoryContext,
  tool: ServerToolName,
  input: ActionInput,
  output: z.output<ReturnType<typeof z.json>>,
  /** The type of the record the call names, read before a deletion removes it. */
  namedType?: EntityType,
): Effect.fn.Return<Receipt, WorkFailure> {
  const definition: ToolDefinition = mcpTools[tool];
  const message = definition.publishes?.find((entry) => entry.kind === "message");
  if (tool === "delete_records") return { kind: "done", tool };
  if (message) {
    const posted = z
      .object({
        [message.id]: z.uuid(),
        [message.conversationId]: z.uuid(),
        [message.threadId]: z.uuid().nullable(),
      })
      .safeParse(output);
    if (posted.success)
      return {
        kind: "message",
        id: posted.data[message.id]!,
        conversationId: posted.data[message.conversationId]!,
        threadId: posted.data[message.threadId] ?? null,
      };
  }
  if (tool === "move_messages") {
    const moved = mcpTools.move_messages.output.parse(output);
    return {
      kind: "message",
      id: moved.messageIds[0]!,
      conversationId: moved.conversationId,
      threadId: moved.threadId,
    };
  }
  const { creates } = definition;
  const created = creates && createdRecordIds(output, creates)[0];
  if (creates && created)
    return (yield* recordReceipt(ctx, created, creates.type, false)) ?? { kind: "done", tool };
  const target = definition.targets?.find((entry) => "type" in entry);
  const named = target && fieldValues(input, target.field)[0];
  if (!target || !named) return { kind: "done", tool };
  const deleted = deletedResult.safeParse(output).success;
  return (
    (yield* recordReceipt(ctx, named, namedType ?? target.type, deleted)) ?? { kind: "done", tool }
  );
});

/** The type of the first record a call's input names, while it still exists. */
const namedRecordType = Effect.fn("namedRecordType")(function* (
  ctx: RepositoryContext,
  tool: ServerToolName,
  input: ActionInput,
) {
  const definition: ToolDefinition = mcpTools[tool];
  const target = definition.targets?.find((entry) => "type" in entry);
  const named = target && fieldValues(input, target.field)[0];
  if (!named) return undefined;
  const [record] = yield* step(() =>
    ctx.db
      .select({ entityType: entities.entityType })
      .from(entities)
      .where(
        and(eq(entities.organizationId, ctx.scope.organizationId), eq(entities.entityId, named)),
      ),
  );
  return record?.entityType;
});

export const runProposalAction = Effect.fn("runProposalAction")(function* (
  ctx: RepositoryContext,
  identity: SessionIdentity,
  agent: Agent,
  proposal: {
    id: string;
    userAgentId: string;
    turnId: string | null;
    action: ProposalAction;
    targetBasis: unknown;
  },
) {
  const { action } = proposal;
  const proposed = proposalTargetBasis.safeParse(proposal.targetBasis);
  if (!proposed.success) return yield* failWork(new ConflictError(staleProposalError));
  const { turnId, userAgentId } = proposal;
  let key: string | null = null;
  let revision: number | null = null;
  if (turnId) {
    const [source] = yield* step(() =>
      ctx.db
        .select({
          revision: agentSessions.sourceRevision,
          key: agentSessions.key,
          origin: agentSessions.originConversationId,
          destination: agentSessions.destinationConversationId,
        })
        .from(agentTurns)
        .innerJoin(agentSessions, eq(agentSessions.id, agentTurns.sessionId))
        .innerJoin(userAgents, eq(userAgents.id, agentTurns.userAgentId))
        .where(
          and(
            eq(agentTurns.id, turnId),
            eq(agentTurns.userAgentId, userAgentId),
            eq(agentTurns.organizationId, identity.organizationId),
            eq(agentTurns.ownerUserId, identity.userId),
            eq(agentTurns.agentActorEntityId, agent.entityId),
            eq(agentTurns.resetGeneration, agentSessions.resetGeneration),
            isNull(agentTurns.interruption),
            eq(userAgents.enabled, true),
            liveParent(sql`${agentTurns.sessionId}`),
            currentTaskScope(agentTurns.sessionId),
          ),
        ),
    );
    if (!source) return yield* failWork(new ConflictError(staleProposalError));
    for (const conversationId of new Set([source.origin, source.destination]))
      if (conversationId) yield* step(() => requirePlace(ctx.db, identity, { conversationId }));
    key = source.key;
    revision = source.revision;
  } else {
    const [external] = yield* step(() =>
      ctx.db
        .select({ id: userAgents.id })
        .from(userAgents)
        .where(
          and(
            eq(userAgents.id, userAgentId),
            eq(userAgents.kind, "external"),
            eq(userAgents.enabled, true),
          ),
        ),
    );
    if (!external) return yield* failWork(new ConflictError(staleProposalError));
  }
  const current = yield* checkProposalAccess(ctx, identity, action, key, turnId).pipe(
    Effect.catch((error) =>
      action.tool === "update_custom_tables" && error.cause instanceof ConflictError
        ? failWork(new ConflictError(staleProposalError))
        : Effect.fail(error),
    ),
  );
  if (revision !== null) current.sourceRevision = revision;
  if (canonicalJson(proposed.data) !== canonicalJson(current))
    return yield* failWork(new ConflictError(staleProposalError));
  yield* bindTargets(ctx, proposed.data);
  for (const [id, revision] of Object.entries(current.watchRevisions ?? {})) {
    const [bound] = yield* step(() =>
      ctx.db
        .update(agentSubscriptions)
        .set({ revision })
        .where(
          and(
            eq(agentSubscriptions.id, id),
            eq(agentSubscriptions.revision, revision),
            eq(agentSubscriptions.userAgentId, userAgentId),
          ),
        )
        .returning({ id: agentSubscriptions.id }),
    );
    if (!bound) return yield* failWork(new ConflictError(staleProposalError));
  }
  const tool = proposableTool(action.tool);
  if (!tool)
    return yield* failWork(
      new ValidationError(retiredToolHint(action.tool) ?? "This tool cannot wait for approval."),
    );
  const noFileContent = async () => {
    throw new Error("Proposal actions cannot read stored file content.");
  };
  const handlers = serverToolHandlers(
    ctx,
    identity,
    agent,
    turnId
      ? {
          kind: "proposal",
          id: proposal.id,
          turnId,
          userAgentId,
          agentReview: action.agentReview,
        }
      : { kind: "external", userAgentId, approvedProposalId: proposal.id },
    { bytes: noFileContent, preview: noFileContent },
  );
  // SAFETY: parseInput parses with the registry entry for `tool`, the input this handler takes.
  const handler = handlers[tool] as (input: McpInput<ServerToolName>) => Promise<object>;
  const namedType = yield* namedRecordType(ctx, tool, action.input);
  const result = yield* step(() => handler(parseInput(tool, action.input, proposal.id)));
  const output = z
    .json()
    .parse(
      JSON.parse(JSON.stringify(mcpTools[tool].output.parse(JSON.parse(JSON.stringify(result))))),
    );
  return { receipt: yield* receiptFor(ctx, tool, action.input, output, namedType), output };
});
