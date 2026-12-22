import { atLeast, type ReadWriteLevel } from "@substrate/contracts/access/levels";
import type { ContextEntityType, DiscussionTarget } from "@substrate/contracts/context/input";
import { discussionTypes } from "@substrate/contracts/records";

import { requireOpenAccess } from "../../core/entities/archive";
import type { DatabaseExecutor } from "../../core/executor";
import type { RepositoryContext } from "../../core/repository-context";
import { previousRequest, recordRequest, requestFingerprint } from "../../core/requests/once";
import type { SessionIdentity } from "../../core/session/identity";
import { workspaceContext } from "../../core/session/workspace";
import { AccessDeniedError, ValidationError } from "../../errors";
import { recordActivity } from "../activity/activity";
import { requireMessage, visibleConversations } from "../messaging/access";
import { sourceThreadDiscussion } from "../messaging/discussion-target";
import { discussionOf, ensureDiscussion } from "../messaging/discussions";
import { messageViews, selectMessages } from "../messaging/messages/messages";
import { recordFollowing, setRecordFollowing } from "../messaging/record-following";
import { messagingConversations, messagingMessages } from "../messaging/schema";
import { referenceChangeHints } from "../realtime/routing";
import type { CreateTaskInput } from "../tasks/contracts";
import { createTaskFromReadMessage } from "../tasks/create-from-message";
import { taskRepository } from "../tasks/repository";
import { requireContextTarget } from "./access";
import { messagePage } from "./message-references/message-page";
import { recordLabels } from "./records/labels";
import { contextRecordLinks } from "./records/links";
import { related, type RelatedOptions } from "./records/related";
import { messageEntityReferences } from "./schema";
import { contextSearch } from "./search";
import type { SourceMessage } from "./source";
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

interface ReferenceTarget {
  id: string;
  type?: ContextEntityType;
}

async function referenceEndpoints(
  ctx: RepositoryContext,
  scope: SessionIdentity,
  source: SourceMessage,
  target: ReferenceTarget,
  level: ReadWriteLevel,
) {
  const { message, conversation } = await requireMessage(ctx.db, scope, source.messageId);
  const subjectAccess = conversation.subjectEntityId
    ? await ctx.requireAccess(conversation.subjectEntityId, "comment")
    : undefined;
  if (message.deletedAt && level === "edit") throw new AccessDeniedError();
  if (source.conversationId && message.conversationId !== source.conversationId)
    throw new AccessDeniedError();
  if (conversation.organizationId !== scope.organizationId) throw new AccessDeniedError();
  const work = await requireContextTarget(ctx, target.id, level);
  if (target.type && work.entityType !== target.type) throw new AccessDeniedError();
  requireOpenAccess(work);
  if (subjectAccess) requireOpenAccess(subjectAccess);
  return { conversation, work };
}

function hintReferenceChange(
  ctx: RepositoryContext,
  scope: SessionIdentity,
  work: Awaited<ReturnType<typeof referenceEndpoints>>["work"],
  messageId: string,
  conversationId: string,
) {
  for (const hint of referenceChangeHints(
    scope.organizationId,
    [
      {
        entityId: work.entityId,
        entityType: work.entityType,
        accessEntityId: work.accessEntityId,
      },
    ],
    { id: messageId, conversationId },
  ))
    ctx.effects.hint(hint);
}

function recordReferenceActivity(
  ctx: RepositoryContext,
  action: "discussion_linked" | "discussion_unlinked",
  work: Awaited<ReturnType<typeof referenceEndpoints>>["work"],
  conversationId: string,
  source: SourceMessage,
) {
  return recordActivity(
    ctx,
    { entityId: work.entityId, action, message: { conversationId, messageId: source.messageId } },
    work,
  );
}

export async function attachReference(
  ctx: RepositoryContext,
  scope: SessionIdentity,
  source: SourceMessage,
  target: ReferenceTarget,
) {
  const { conversation, work } = await referenceEndpoints(ctx, scope, source, target, "edit");
  const rows = await ctx.db
    .insert(messageEntityReferences)
    .values({
      organizationId: scope.organizationId,
      conversationId: conversation.id,
      messageId: source.messageId,
      entityId: target.id,
      entityType: work.entityType,
      purpose: "association",
      createdByActorEntityId: ctx.scope.actorEntityId,
    })
    .onConflictDoNothing()
    .returning();
  if (rows.length)
    await recordReferenceActivity(ctx, "discussion_linked", work, conversation.id, source);
  if (rows.length) hintReferenceChange(ctx, scope, work, source.messageId, conversation.id);
  return rows.length > 0;
}

export async function detachReference(
  ctx: RepositoryContext,
  scope: SessionIdentity,
  source: SourceMessage,
  target: ReferenceTarget,
) {
  const { db } = ctx;
  const { conversation, work } = await referenceEndpoints(ctx, scope, source, target, "view");
  const [reference] = await db
    .select()
    .from(messageEntityReferences)
    .where(
      and(
        eq(messageEntityReferences.messageId, source.messageId),
        eq(messageEntityReferences.entityId, target.id),
        eq(messageEntityReferences.organizationId, scope.organizationId),
        eq(messageEntityReferences.purpose, "association"),
      ),
    );
  if (!reference) return false;
  if (reference.createdByActorEntityId !== ctx.scope.actorEntityId && !atLeast(work.level, "owner"))
    throw new AccessDeniedError();
  const rows = await db
    .delete(messageEntityReferences)
    .where(
      and(
        eq(messageEntityReferences.messageId, source.messageId),
        eq(messageEntityReferences.entityId, target.id),
        eq(messageEntityReferences.purpose, "association"),
      ),
    )
    .returning();
  if (rows.length)
    await recordReferenceActivity(ctx, "discussion_unlinked", work, conversation.id, source);
  if (rows.length) hintReferenceChange(ctx, scope, work, source.messageId, conversation.id);
  return rows.length > 0;
}

export function createContextRepository(context: RepositoryContext, scope: SessionIdentity) {
  const { db } = context;
  const transaction = <T>(work: (ctx: RepositoryContext) => Promise<T>) =>
    context.transaction(work);
  async function messageTargets(targets: { conversationId: string; messageId: string }[]) {
    if (targets.length > 50) throw new ValidationError("At most 50 messages are allowed.");
    const ids = [...new Set(targets.map((target) => target.messageId))];
    if (!ids.length) return [];
    const thread = alias(messagingMessages, "thread");
    const targetIds = db.$with("target_ids").as(
      db
        .select({ id: sql<string>`requested.id`.as("id") })
        .from(sql`unnest(${sql.param(ids)}::uuid[]) AS requested(id)`)
        .union(
          db
            .select({ id: sql<string>`${thread.threadId}`.as("id") })
            .from(thread)
            .where(
              and(sql`${thread.id} = ANY(${sql.param(ids)}::uuid[])`, isNotNull(thread.threadId)),
            ),
        ),
    );
    const rows = await selectMessages(db.with(targetIds), scope)
      .innerJoin(
        messagingConversations,
        eq(messagingConversations.id, messagingMessages.conversationId),
      )
      .where(
        and(
          sql`${messagingMessages.id} = ANY(ARRAY(SELECT "id" FROM ${targetIds}))`,
          visibleConversations(db, scope),
        ),
      );
    const byId = new Map(rows.map((row) => [row.message.id, row]));
    const found = new Map<string, { target: (typeof rows)[number]; root: (typeof rows)[number] }>();
    for (const { conversationId, messageId } of targets) {
      const target = byId.get(messageId);
      if (!target || target.message.conversationId !== conversationId) continue;
      const root = target.message.threadId ? byId.get(target.message.threadId) : target;
      if (root) found.set(messageId, { target, root });
    }
    if (!found.size) return [];
    const shown = [...new Set([...found.values()].flatMap(({ target, root }) => [target, root]))];
    const conversationIds = [...new Set(shown.map((row) => row.message.conversationId))];
    const views = new Map(
      (await messageViews(db, scope, context.scope.actorEntityId, conversationIds, shown)).map(
        (view) => [view.id, view],
      ),
    );
    return [...found.values()].map(({ target, root }) => {
      const message = views.get(target.message.id)!;
      return root === target ? { message } : { message, root: views.get(root.message.id)! };
    });
  }
  return {
    messagePage: (messageIds: string[]) => messagePage(context, scope, messageIds),
    ...contextRecordLinks(context),
    async createTaskFromMessage(
      input: CreateTaskInput & {
        requestId: string;
        messageId: string;
        useSourceThreadAsDiscussion?: boolean;
      },
    ) {
      return transaction(async (ctx) => {
        const { conversation, message } = await requireMessage(ctx.db, scope, input.messageId);
        if (message.deletedAt) throw new AccessDeniedError();
        if (conversation.organizationId !== scope.organizationId) throw new AccessDeniedError();
        const project = await ctx.requireAccess(input.projectEntityId, "edit");
        const fingerprint = requestFingerprint({
          messageId: input.messageId,
          projectEntityId: input.projectEntityId,
          title: input.title.trim(),
          description: input.description ?? "",
          status: input.status ?? null,
          priority: input.priority ?? "none",
          assigneeActorEntityId: input.assigneeActorEntityId ?? null,
          dueDate: input.dueDate ?? null,
          parentTaskEntityId: input.parentTaskEntityId ?? null,
          useSourceThreadAsDiscussion: input.useSourceThreadAsDiscussion,
          variant: input.variant,
          variantExtensions: input.variantExtensions,
        });
        const existing = await previousRequest(
          ctx,
          "task_from_message",
          input.requestId,
          fingerprint,
        );
        if (existing)
          return {
            ...(await taskRepository(ctx).get(existing)),
            sourceThreadDiscussion: !!input.useSourceThreadAsDiscussion,
          };
        const task = await createTaskFromReadMessage(
          ctx,
          scope,
          project,
          input,
          { conversation, message },
          input.useSourceThreadAsDiscussion,
        );
        await recordRequest(ctx, "task_from_message", input.requestId, task.entityId);
        return task;
      });
    },
    async attach(messageId: string, entityId: string) {
      return transaction(async (ctx) => {
        return attachReference(ctx, scope, { messageId }, { id: entityId });
      });
    },
    async detach(messageId: string, entityId: string) {
      return transaction(async (ctx) => {
        return detachReference(ctx, scope, { messageId }, { id: entityId });
      });
    },
    related: (entityId: string, options?: RelatedOptions) =>
      related(context, scope, entityId, options),
    /** Opens the record's discussion on first use and returns its conversation ID. */
    discussion: (entityId: string) => ensureDiscussion(context, entityId),
    /** The record's discussion, or null while nobody has opened it. */
    async findDiscussion(entityId: string): Promise<DiscussionTarget> {
      await context.requireAccess(entityId, "view", { type: discussionTypes });
      return (
        (await sourceThreadDiscussion(context, scope, entityId)) ?? {
          kind: "conversation",
          conversationId: await discussionOf(context, entityId),
          threadId: null,
          unavailable: false,
        }
      );
    },
    async openDiscussion(entityId: string) {
      await context.requireAccess(entityId, "view", { type: discussionTypes });
      const fixed = await sourceThreadDiscussion(context, scope, entityId);
      if (fixed) {
        if (fixed.unavailable) throw new AccessDeniedError();
        return fixed;
      }
      return {
        kind: "conversation" as const,
        conversationId: await ensureDiscussion(context, entityId),
        threadId: null,
        unavailable: false,
      };
    },
    /** Whether the person follows the record's discussion, and whether by their own choice. */
    recordFollowing: (entityId: string) => recordFollowing(context, scope, entityId),
    /** Follows or unfollows the record's discussion, which opens on first use. */
    followRecord: (entityId: string, following: boolean) =>
      setRecordFollowing(context, scope, entityId, following),
    messageTargets,
    async messageTarget(conversationId: string, messageId: string) {
      const [target] = await messageTargets([{ conversationId, messageId }]);
      if (!target) throw new AccessDeniedError();
      return target;
    },
    /** Where a live message is now. A link keeps naming a thread's channel after the thread moves. */
    async messageLocation(messageId: string) {
      const { message } = await requireMessage(db, scope, messageId);
      if (message.deletedAt) throw new AccessDeniedError();
      return { conversationId: message.conversationId, threadId: message.threadId };
    },
    search: (input: Parameters<typeof contextSearch>[2], signal?: AbortSignal) =>
      contextSearch(context, scope, input, signal),
    recordLabels: (ids: string[]) => recordLabels(context, scope, ids),
  };
}

export function createContextService(db: DatabaseExecutor, scope: SessionIdentity) {
  type Repository = ReturnType<typeof createContextRepository>;
  const run = async <T>(work: (repository: Repository) => Promise<T>) => {
    const { context } = await workspaceContext(db, scope);
    return work(createContextRepository(context, scope));
  };
  return {
    messagePage: (...args: Parameters<Repository["messagePage"]>) =>
      run((repo) => repo.messagePage(...args)),
    changeRecordLink: (...args: Parameters<Repository["changeRecordLink"]>) =>
      run((repo) => repo.changeRecordLink(...args)),
    createTaskFromMessage: (...args: Parameters<Repository["createTaskFromMessage"]>) =>
      run((repo) => repo.createTaskFromMessage(...args)),
    attach: (...args: Parameters<Repository["attach"]>) => run((repo) => repo.attach(...args)),
    detach: (...args: Parameters<Repository["detach"]>) => run((repo) => repo.detach(...args)),
    related: (...args: Parameters<Repository["related"]>) => run((repo) => repo.related(...args)),
    messageTarget: (...args: Parameters<Repository["messageTarget"]>) =>
      run((repo) => repo.messageTarget(...args)),
    messageTargets: (...args: Parameters<Repository["messageTargets"]>) =>
      run((repo) => repo.messageTargets(...args)),
    messageLocation: (...args: Parameters<Repository["messageLocation"]>) =>
      run((repo) => repo.messageLocation(...args)),
    search: (...args: Parameters<Repository["search"]>) => run((repo) => repo.search(...args)),
  };
}
