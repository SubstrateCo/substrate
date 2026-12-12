import {
  deletableTypes,
  fieldValues,
  mcpCall,
  mcpTools,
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

import { userAgents } from "../../../core/actors/user-agents.schema";
import { requireAppsEnabled } from "../../../core/apps/access";
import { deletableAuthors, requireInteraction } from "../../../core/contacts/access";
import { entities } from "../../../core/entities/schema";
import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { messageReferences } from "../../../core/text/references";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { folderSubtreeIds } from "../../files/library/folder-tree";
import { requireProposalTargets } from "../../mcp/execution/targets";
import { serverToolHandlers } from "../../mcp/handlers";
import { requireMessage } from "../../messaging/access";
import { checkAttachmentRemoval } from "../../messaging/messages/editing/attachment-removal";
import { checkMessageMove } from "../../messaging/messages/editing/message-moves";
import { messagingConversations, messagingMessages } from "../../messaging/schema";
import { projectRepository } from "../../projects/repository";
import { tablesRepository } from "../../tables/repository";
import { liveParent } from "../admission/activity";
import { currentTaskScope } from "../admission/task-scope";
import { requirePlace } from "../place";
import { agentSessions } from "../queue/sessions.schema";
import { agentTurnSourceMessages, agentTurns } from "../turns/turns.schema";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";

type Agent = Parameters<typeof serverToolHandlers>[2];
type Receipt = Extract<ProposalOutcome, { status: "executed" }>["receipt"];
type ActionInput = ProposalAction["input"];

const serverToolName = mcpCall.shape.tool;
const quotedUuid = /"([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})"/gi;

function proposableTool(tool: string): ServerToolName | null {
  const parsed = serverToolName.safeParse(tool);
  if (!parsed.success) return null;
  const name = parsed.data;
  const definition: ToolDefinition = mcpTools[name];
  return !definition.readOnly && !definition.liveTurnOnly && !definition.ownWork ? name : null;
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

async function readableVersion(ctx: RepositoryContext, entityId: string) {
  return (await ctx.requireAccess(entityId, "view")).entity;
}

async function namedTargets(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  ids: Set<string>,
  recordTargetIds: ReadonlySet<string>,
): Promise<ProposalTargetBasis> {
  const basis: ProposalTargetBasis = { entities: {}, conversations: {} };
  let rest = [...ids];
  if (!rest.length) return basis;
  const named = await ctx.db
    .select({
      entityId: entities.entityId,
      organizationId: entities.organizationId,
      entityType: entities.entityType,
    })
    .from(entities)
    .where(inArray(entities.entityId, rest));
  const records = named.filter(
    (entity) => entity.entityType !== "channel" || recordTargetIds.has(entity.entityId),
  );
  for (const entity of records) {
    if (entity.organizationId !== ctx.scope.organizationId) throw new AccessDeniedError();
    if (entity.entityType === "actor") await ctx.requireActiveActor(entity.entityId);
    else
      basis.entities[entity.entityId] = (
        await readableVersion(ctx, entity.entityId)
      ).updatedAt.toISOString();
  }
  rest = rest.filter((id) => !records.some((entity) => entity.entityId === id));
  if (!rest.length) return basis;
  const conversations = await ctx.db
    .select({
      id: messagingConversations.id,
      kind: messagingConversations.kind,
      private: messagingConversations.private,
      version: messagingConversations.version,
    })
    .from(messagingConversations)
    .where(inArray(messagingConversations.id, rest));
  for (const { id, ...audience } of conversations) {
    await requirePlace(ctx.db, identity, { conversationId: id });
    basis.conversations[id] = audience;
  }
  rest = rest.filter((id) => !conversations.some((conversation) => conversation.id === id));
  if (!rest.length) return basis;
  const messages = await ctx.db
    .select({ id: messagingMessages.id })
    .from(messagingMessages)
    .where(inArray(messagingMessages.id, rest));
  for (const { id } of messages) {
    const { conversation, message } = await requireMessage(ctx.db, identity, id);
    if (conversation.organizationId !== identity.organizationId || message.deletedAt)
      throw new AccessDeniedError();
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
}

/** The access each record type needs before its deletion can wait for the owner. */
async function requireDeletable(ctx: RepositoryContext, recordId: string) {
  const { entity } = await ctx.requireAccess(recordId, "view");
  if (entity.entityType === "task") await ctx.requireAccess(recordId, "edit", { type: "task" });
  else if (entity.entityType === "project") {
    const project = await projectRepository(ctx).get(recordId);
    await ctx.requireAccess(recordId, "owner", { type: "project" });
    if (!project.archivedAt) throw new ValidationError("Archive the project first.");
  } else if (entity.entityType === "contact_interaction") {
    const { interaction } = await requireInteraction(ctx, recordId);
    const author = interaction.createdByActorEntityId;
    if (!(await deletableAuthors(ctx, [author])).has(author)) throw new AccessDeniedError();
  } else if (entity.entityType === "file" || entity.entityType === "file_folder") {
    await ctx.requireStructuralAccess(recordId, "owner", { type: entity.entityType });
    if (entity.entityType === "file_folder" && (await folderSubtreeIds(ctx, recordId)).length > 1)
      throw new ValidationError("Move or delete this folder's contents first.");
  } else if (entity.entityType === "table" || entity.entityType === "interface") {
    await ctx.requireStructuralAccess(recordId, "owner", { type: entity.entityType });
  } else
    throw new ValidationError(
      `delete_records does not work for a ${entity.entityType}. It works for ${deletableTypes.join(", ")}.`,
    );
}

async function precheck(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  tool: ServerToolName,
  input: ActionInput,
) {
  const requestId = crypto.randomUUID();
  const parsed = parseInput(tool, input, requestId);
  if (tool === "delete_records") {
    const batch = mcpTools.delete_records.input.parse({ ...input, requestId });
    for (const recordId of batch.recordIds) {
      const { entity } = await ctx.requireAccess(recordId, "view");
      if (entity.entityType !== batch.recordType)
        throw new ValidationError(`Every record ID must be a ${batch.recordType}.`);
      await requireDeletable(ctx, recordId);
    }
  }
  const definition: ToolDefinition = mcpTools[tool];
  if (definition.approval === "owner") await requireProposalTargets(ctx, identity, tool, parsed);
  if (tool === "reply") {
    const reply = mcpTools.reply.input.parse({ ...input, requestId });
    if (!reply.to) throw new ValidationError("Reply to the turn's own place without approval.");
    if (reply.attachments?.length || !reply.body.trim())
      throw new ValidationError("Propose a text message without attachments.");
    if (reply.ask)
      throw new ValidationError("Background work cannot ask your owner. Reply without ask.");
    messageReferences(reply.body);
    await requirePlace(ctx.db, identity, reply.to);
  } else if (tool === "remove_message_attachments") {
    const value = mcpTools.remove_message_attachments.input.parse({ ...input, requestId });
    await checkAttachmentRemoval(ctx, identity, value.attachments);
  } else if (tool === "move_messages") {
    await checkMessageMove(
      ctx,
      identity,
      mcpTools.move_messages.input.parse({ ...input, requestId }),
    );
  } else if (tool === "delete_table_rows") {
    const value = mcpTools.delete_table_rows.input.parse({ ...input, requestId });
    for (const mutation of value.mutations)
      await tablesRepository(ctx).getRow(value.tableId, mutation.rowId);
  }
}
export async function checkProposalAccess(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  action: ProposalAction,
  sessionKey: string,
  turnId: string,
): Promise<ProposalTargetBasis> {
  const tool = proposableTool(action.tool);
  if (!tool) throw new ValidationError("This tool cannot wait for approval.");
  if (Object.hasOwn(action.input, "requestId")) throw new ValidationError("Invalid proposal.");
  await requireAppsEnabled(ctx, toolApps(tool).filter(isOptionalApp));
  await precheck(ctx, identity, tool, action.input);
  const definition: ToolDefinition = mcpTools[tool];
  const recordTargetIds = new Set(
    (definition.targets ?? []).flatMap((target) =>
      "type" in target ? fieldValues(action.input, target.field).map((id) => id.toLowerCase()) : [],
    ),
  );
  const ids = namedUuids(action.input);
  const session = parseSessionKey(sessionKey);
  if (session?.kind === "task") ids.add(session.id);
  const [source] = await ctx.db
    .select({ id: agentTurnSourceMessages.messageId })
    .from(agentTurnSourceMessages)
    .where(
      and(
        eq(agentTurnSourceMessages.turnId, turnId),
        eq(agentTurnSourceMessages.organizationId, identity.organizationId),
      ),
    )
    .orderBy(desc(agentTurnSourceMessages.messageId))
    .limit(1);
  if (source) ids.add(source.id);
  const basis = await namedTargets(ctx, identity, ids, recordTargetIds);
  if (source) basis.sourceMessageId = source.id;
  return basis;
}

async function bindTarget(write: Promise<unknown[]>) {
  if (!(await write).length) throw new ConflictError(staleProposalError);
}

function bindWork(ctx: RepositoryContext, entityId: string, updatedAt: string) {
  return bindTarget(
    ctx.db
      .update(entities)
      .set({ updatedAt: sql`${entities.updatedAt}` })
      .where(
        and(
          eq(entities.organizationId, ctx.scope.organizationId),
          eq(entities.entityId, entityId),
          // The basis keeps milliseconds, as JavaScript dates do.
          sql`date_trunc('milliseconds', ${entities.updatedAt}) = ${updatedAt}::timestamptz`,
        ),
      )
      .returning({ entityId: entities.entityId }),
  );
}

function bindConversation(
  ctx: RepositoryContext,
  id: string,
  audience: ProposalTargetBasis["conversations"][string],
) {
  return bindTarget(
    ctx.db
      .update(messagingConversations)
      .set({ version: sql`${messagingConversations.version}` })
      .where(
        and(
          eq(messagingConversations.id, id),
          eq(messagingConversations.kind, audience.kind),
          eq(messagingConversations.private, audience.private),
          eq(messagingConversations.version, audience.version),
        ),
      )
      .returning({ id: messagingConversations.id }),
  );
}

function bindMessage(
  ctx: RepositoryContext,
  id: string,
  threadId: string | null,
  conversationId: string | undefined,
  editedAt: string | null | undefined,
) {
  return bindTarget(
    ctx.db
      .update(messagingMessages)
      .set({ threadId: sql`${messagingMessages.threadId}` })
      .where(
        and(
          eq(messagingMessages.id, id),
          isNull(messagingMessages.deletedAt),
          editedAt == null
            ? isNull(messagingMessages.editedAt)
            : sql`date_trunc('milliseconds', ${messagingMessages.editedAt}) = ${editedAt}::timestamptz`,
          threadId === null
            ? isNull(messagingMessages.threadId)
            : eq(messagingMessages.threadId, threadId),
          conversationId === undefined
            ? undefined
            : eq(messagingMessages.conversationId, conversationId),
        ),
      )
      .returning({ id: messagingMessages.id }),
  );
}

async function bindTargets(ctx: RepositoryContext, basis: ProposalTargetBasis) {
  for (const [id, version] of Object.entries(basis.entities)) await bindWork(ctx, id, version);
  for (const [id, audience] of Object.entries(basis.conversations))
    await bindConversation(ctx, id, audience);
  for (const [id, threadId] of Object.entries(basis.messages ?? {}))
    await bindMessage(
      ctx,
      id,
      threadId,
      basis.messageConversations?.[id],
      basis.messageEdits?.[id],
    );
}

const deletedResult = z.object({ deleted: z.literal(true) });

/** The record of a receipt. A deleted record that is gone takes the tool's declared type. */
async function recordReceipt(
  ctx: RepositoryContext,
  entityId: string,
  declared: EntityType | readonly EntityType[] | undefined,
  deleted: boolean,
): Promise<Receipt | undefined> {
  const [record] = await ctx.db
    .select({ entityType: entities.entityType })
    .from(entities)
    .where(
      and(eq(entities.organizationId, ctx.scope.organizationId), eq(entities.entityId, entityId)),
    );
  const types = declared === undefined ? [] : [declared].flat();
  const entityType = record?.entityType ?? (deleted && types.length === 1 ? types[0] : undefined);
  if (!entityType) return undefined;
  return deleted
    ? { kind: "record", entityType, entityId, deleted: true }
    : { kind: "record", entityType, entityId };
}

/**
 * Names what an approved call did: the message it published, the record it created, or the
 * first record its input names, which it changed or deleted.
 */
async function receiptFor(
  ctx: RepositoryContext,
  tool: ServerToolName,
  input: ActionInput,
  output: z.output<ReturnType<typeof z.json>>,
  /** The type of the record the call names, read before a deletion removes it. */
  namedType?: EntityType,
): Promise<Receipt> {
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
  const created = creates && fieldValues(output, creates.field)[0];
  if (creates && created)
    return (await recordReceipt(ctx, created, creates.type, false)) ?? { kind: "done", tool };
  const target = definition.targets?.find((entry) => "type" in entry);
  const named = target && fieldValues(input, target.field)[0];
  if (!target || !named) return { kind: "done", tool };
  const deleted = deletedResult.safeParse(output).success;
  return (
    (await recordReceipt(ctx, named, namedType ?? target.type, deleted)) ?? { kind: "done", tool }
  );
}

/** The type of the first record a call's input names, while it still exists. */
async function namedRecordType(ctx: RepositoryContext, tool: ServerToolName, input: ActionInput) {
  const definition: ToolDefinition = mcpTools[tool];
  const target = definition.targets?.find((entry) => "type" in entry);
  const named = target && fieldValues(input, target.field)[0];
  if (!named) return undefined;
  const [record] = await ctx.db
    .select({ entityType: entities.entityType })
    .from(entities)
    .where(
      and(eq(entities.organizationId, ctx.scope.organizationId), eq(entities.entityId, named)),
    );
  return record?.entityType;
}

export async function runProposalAction(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  agent: Agent,
  proposal: { id: string; turnId: string; action: ProposalAction; targetBasis: unknown },
) {
  const { action } = proposal;
  const proposed = proposalTargetBasis.safeParse(proposal.targetBasis);
  if (!proposed.success) throw new ConflictError(staleProposalError);
  const [source] = await ctx.db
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
        eq(agentTurns.id, proposal.turnId),
        eq(agentTurns.organizationId, identity.organizationId),
        eq(agentTurns.ownerUserId, identity.userId),
        eq(agentTurns.agentActorEntityId, agent.entityId),
        eq(agentTurns.resetGeneration, agentSessions.resetGeneration),
        isNull(agentTurns.interruption),
        eq(userAgents.enabled, true),
        liveParent(sql`${agentTurns.sessionId}`),
        currentTaskScope(agentTurns.sessionId),
      ),
    );
  if (!source) throw new ConflictError(staleProposalError);
  for (const conversationId of new Set([source.origin, source.destination]))
    if (conversationId) await requirePlace(ctx.db, identity, { conversationId });
  const current = await checkProposalAccess(ctx, identity, action, source.key, proposal.turnId);
  if (source.revision !== null) current.sourceRevision = source.revision;
  if (canonicalJson(proposed.data) !== canonicalJson(current))
    throw new ConflictError(staleProposalError);
  await bindTargets(ctx, proposed.data);
  const tool = proposableTool(action.tool);
  if (!tool) throw new ValidationError("This tool cannot wait for approval.");
  const noFileContent = async () => {
    throw new Error("Proposal actions cannot read stored file content.");
  };
  const handlers = serverToolHandlers(
    ctx,
    identity,
    agent,
    { kind: "proposal", id: proposal.id, turnId: proposal.turnId },
    { bytes: noFileContent, preview: noFileContent },
  );
  // SAFETY: parseInput parses with the registry entry for `tool`, the input this handler takes.
  const handler = handlers[tool] as (input: McpInput<ServerToolName>) => Promise<object>;
  const namedType = await namedRecordType(ctx, tool, action.input);
  const result = await handler(parseInput(tool, action.input, proposal.id));
  const output = z
    .json()
    .parse(
      JSON.parse(JSON.stringify(mcpTools[tool].output.parse(JSON.parse(JSON.stringify(result))))),
    );
  return { receipt: await receiptFor(ctx, tool, action.input, output, namedType), output };
}
