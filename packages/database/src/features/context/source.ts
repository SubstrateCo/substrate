import type { ContextEntityType } from "@substrate/contracts/context/input";

import type { RepositoryContext } from "../../core/repository-context";
import type { SessionIdentity } from "../../core/session/identity";
import { AccessDeniedError } from "../../errors";
import { recordActivities, recordActivity } from "../activity/activity";
import { requireMessage } from "../messaging/access";
import { referenceChangeHints } from "../realtime/routing";
import { messageEntityReferences } from "./schema";

export interface SourceMessage {
  /** Omitted: the message's own conversation. */
  conversationId?: string;
  messageId: string;
}

/** A record that a workflow has just created, in this transaction. */
export interface CreatedRecord {
  entityId: string;
  entityType: ContextEntityType;
  /** The record's access container: itself for a root, its parent for a child. */
  accessEntityId: string;
}

/** A message the workflow has already read with `requireMessage` for this reader. */
export type ReadMessage = Awaited<ReturnType<typeof requireMessage>>;

/**
 * Marks new records created from one message in one batch: validates the message once, inserts
 * all `source` references together, records `created_from_message` activity for each record, and
 * emits realtime hints.
 */
export async function recordSources(
  ctx: RepositoryContext,
  source: SourceMessage,
  records: CreatedRecord[],
  reader: SessionIdentity | ReadMessage | undefined = ctx.scope.userId
    ? { ...ctx.scope, userId: ctx.scope.userId }
    : undefined,
) {
  if (!records.length) return;
  const { organizationId, actorEntityId } = ctx.scope;
  if (!reader) throw new AccessDeniedError();
  const { conversation, message } =
    "message" in reader ? reader : await requireMessage(ctx.db, reader, source.messageId);
  const named =
    message.id === source.messageId &&
    (source.conversationId === undefined || conversation.id === source.conversationId);
  if (!named || message.deletedAt || conversation.organizationId !== organizationId)
    throw new AccessDeniedError();
  const reference = { conversationId: conversation.id, messageId: message.id };
  await ctx.db.insert(messageEntityReferences).values(
    records.map((record) => ({
      organizationId,
      ...reference,
      entityId: record.entityId,
      entityType: record.entityType,
      purpose: "source" as const,
      createdByActorEntityId: actorEntityId,
    })),
  );
  await recordActivities(
    ctx,
    records.map((record) => ({
      entityId: record.entityId,
      action: "created_from_message" as const,
      message: reference,
    })),
    records,
  );
  for (const hint of referenceChangeHints(organizationId, records, {
    id: message.id,
    conversationId: conversation.id,
  }))
    ctx.effects.hint(hint);
}

/**
 * Marks a new record as created from a message: the `source` message reference and a
 * `created_from_message` event that names the message. The reader must be able to read the
 * message, which must be live and in the scope's organization. Pass the message the workflow has
 * already read, or the reader to read it as; the scope's person reads it by default.
 */
export function recordSource(
  ctx: RepositoryContext,
  source: SourceMessage,
  record: CreatedRecord,
  reader?: SessionIdentity | ReadMessage,
) {
  return recordSources(ctx, source, [record], reader);
}

/**
 * Associates a newly created record with its already-authorized source message in the same
 * transaction, recording `discussion_linked` activity.
 */
export async function recordAssociation(
  ctx: RepositoryContext,
  source: { conversationId: string; messageId: string },
  record: CreatedRecord,
) {
  await ctx.db.insert(messageEntityReferences).values({
    organizationId: ctx.scope.organizationId,
    ...source,
    entityId: record.entityId,
    entityType: record.entityType,
    purpose: "association",
    createdByActorEntityId: ctx.scope.actorEntityId,
  });
  await recordActivity(
    ctx,
    { entityId: record.entityId, action: "discussion_linked", message: source },
    record,
  );
}
