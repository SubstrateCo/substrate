import { permissionLevels } from "@substrate/contracts/access/levels";
import { contextEntityTypes, type ContextEntityType } from "@substrate/contracts/context/input";
import type { DealOutcome } from "@substrate/contracts/crm/input";
import { accessNotificationKinds, shouldAlert } from "@substrate/contracts/notifications/alerts";
import { realtimeKeys } from "@substrate/contracts/realtime";
import type { EntityType } from "@substrate/contracts/records";
import type { TaskStatus } from "@substrate/contracts/tasks";

import { joinedActorAvatar, joinedActorProvider } from "../../core/actors/avatar";
import {
  joinActorProfile,
  joinedActorName,
  joinedActorPicture,
} from "../../core/actors/joined-profile";
import { actors } from "../../core/actors/schema";
import { effectsFor } from "../../core/effects";
import { displayTitle } from "../../core/entities/header";
import { entities } from "../../core/entities/schema";
import type { DatabaseExecutor } from "../../core/executor";
import { disabledEntityTypesQuery } from "../../core/permissions/app-visibility";
import { entityGrants } from "../../core/permissions/schema";
import {
  memberEditedTypes,
  viewerAccessQuery,
  type PrecomputedAccessColumns,
} from "../../core/permissions/visibility";
import type { RepositoryContext } from "../../core/repository-context";
import type { SessionIdentity } from "../../core/session/identity";
import { workspaceContext } from "../../core/session/workspace";
import { accessRequests } from "../access-requests/schema";
import { entityActivity } from "../activity/schema";
import { messageExcerpts } from "../context/message-references/message-excerpt";
import { crmDeals } from "../crm/schema";
import { precomputedConversationVisible, visibleConversations } from "../messaging/access";
import { conversationDisplayName } from "../messaging/display-name";
import { advanceReadPosition } from "../messaging/read-state/read-position";
import {
  messagingConversations,
  messagingMessages,
  messagingParticipants,
} from "../messaging/schema";
import { tasks } from "../tasks/tasks.schema";
import { toFeedItem } from "./feed-item";
import { createNotificationGroups } from "./groups";
import {
  accountColumns,
  accountJoin,
  toAccount,
  toConversation,
  toWorkspace,
  workspaceColumns,
  workspaceJoin,
} from "./preferences/preferences";
import {
  notificationPreferences,
  notificationWorkspacePreferences,
} from "./preferences/preferences.schema";
import { notifications } from "./schema";
import { and, desc, eq, inArray, isNotNull, isNull, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

function isRecordType(type: string | null): type is ContextEntityType {
  return contextEntityTypes.some((target) => target === type);
}

export function createFeedRepository(ctx: RepositoryContext, scope: SessionIdentity) {
  const { db } = ctx;
  const service = {
    async list(
      after?: string,
      {
        limit = 100,
        unread = false,
        ids,
      }: { limit?: number; unread?: boolean; ids?: string[] } = {},
    ) {
      let boundary: SQL | undefined;
      if (after) {
        const [anchor] = await db
          .select({ id: notifications.id, at: sql<string>`${notifications.createdAt}::text` })
          .from(notifications)
          .where(
            and(
              eq(notifications.id, after),
              eq(notifications.organizationId, scope.organizationId),
              eq(notifications.recipientActorEntityId, ctx.scope.actorEntityId),
            ),
          );
        if (anchor)
          boundary = sql`(${notifications.createdAt}, ${notifications.id}) < (${anchor.at}::timestamptz, ${anchor.id}::uuid)`;
      }
      const actor = alias(actors, "notice_actor");
      const noticeEntity = alias(entities, "notice_entity");
      const noticeContainer = alias(entities, "notice_container");
      const noticeGrant = alias(entityGrants, "notice_grant");
      const ownParticipant = alias(messagingParticipants, "own_participant");
      const viewerAccess = db.$with("viewer_access").as(
        db
          .select({
            permissionActorId: sql<string>`permission_actor_id`.as("permission_actor_id"),
            isMember: sql<boolean>`is_member`.as("is_member"),
            isAdmin: sql<boolean>`is_admin`.as("is_admin"),
            memberCreatedAt: sql<Date | null>`member_created_at`.as("member_created_at"),
          })
          .from(sql`(${viewerAccessQuery(ctx.scope)}) viewer_access_src`),
      );
      const disabledTypes = db.$with("disabled_types").as(
        db
          .select({
            entityType: sql<EntityType>`entity_type`.as("entity_type"),
          })
          .from(sql`(${disabledEntityTypesQuery(scope.organizationId)}) disabled_types_src`),
      );
      const access: PrecomputedAccessColumns = {
        organizationId: sql`${scope.organizationId}`,
        permissionActorId: sql`"viewer_access"."permission_actor_id"`,
        isMember: sql`"viewer_access"."is_member"`,
        isAdmin: sql`"viewer_access"."is_admin"`,
        disabledTypesRef: sql`"disabled_types"`,
      };
      const entityReadable = sql<boolean>`(${noticeEntity.entityId} IS NOT NULL
        AND ${noticeContainer.entityId} IS NOT NULL
        AND "notice_disabled"."entity_type" IS NULL
        AND (
          (${noticeContainer.entityType} IN (${memberEditedTypes}) AND "viewer_access"."is_member")
          OR (${noticeContainer.entityType} NOT IN (${memberEditedTypes}) AND ${noticeGrant.entityId} IS NOT NULL)
        ))`;
      const conversationVisible = precomputedConversationVisible({
        ...access,
        userId: scope.userId,
        memberCreatedAt: sql`"viewer_access"."member_created_at"`,
        ownParticipant: {
          conversationId: ownParticipant.conversationId,
          organizationId: ownParticipant.organizationId,
          consentedAt: ownParticipant.consentedAt,
        },
        agentActorEntityId: scope.actorEntityId,
      });
      const notices = db
        .with(viewerAccess, disabledTypes)
        .select({
          id: notifications.id,
          kind: notifications.kind,
          readAt: notifications.readAt,
          createdAt: notifications.createdAt,
          entityId: notifications.entityId,
          messageId: notifications.messageId,
          reactionEmoji: notifications.reactionEmoji,
          title: sql<string>`CASE WHEN ${entityReadable} THEN ${displayTitle(noticeEntity)} ELSE '' END`,
          entityType: sql<EntityType | null>`CASE WHEN ${entityReadable} THEN ${noticeEntity.entityType} ELSE NULL END`,
          location: sql<string | null>`CASE WHEN ${entityReadable}
            AND ${noticeEntity.accessEntityId} <> ${noticeEntity.entityId}
            THEN ${noticeEntity.accessEntityId} END`,
          conversationId: messagingConversations.id,
          conversationName: sql<
            string | null
          >`CASE WHEN ${messagingConversations.id} IS NULL THEN NULL ELSE ${conversationDisplayName(db, scope)} END`,
          conversationKind: messagingConversations.kind,
          conversationPrivate: messagingConversations.private,
          threadId: messagingMessages.threadId,
          body: messagingMessages.body,
          actorName: sql<string | null>`${joinedActorName(actor)}`,
          actorImage: joinedActorPicture(actor),
          actorAvatar: joinedActorAvatar(actor),
          actorProvider: joinedActorProvider(actor),
          activityAction: entityActivity.action,
          accessLevel: sql<string | null>`coalesce(${entityActivity.changes}->'after'->>'level',
            CASE WHEN ${notifications.kind} = 'access_requested' THEN ${accessRequests.level}::text
              ELSE (SELECT g.level::text FROM entity_grants g
                WHERE g.organization_id = ${accessRequests.organizationId}
                  AND g.entity_id = ${accessRequests.resourceEntityId}
                  AND g.actor_entity_id = ${accessRequests.requesterActorEntityId}) END)`,
          recordState: sql<
            TaskStatus | DealOutcome | null
          >`CASE WHEN ${notifications.kind} = 'update' THEN coalesce(
            (SELECT ${tasks.status} FROM ${tasks}
              WHERE ${tasks.organizationId} = ${notifications.organizationId}
                AND ${tasks.entityId} = ${notifications.entityId}),
            (SELECT ${crmDeals.outcome} FROM ${crmDeals}
              WHERE ${crmDeals.organizationId} = ${notifications.organizationId}
                AND ${crmDeals.entityId} = ${notifications.entityId})) END`,
          accountPreferences: accountColumns,
          workspacePreferences: workspaceColumns,
          conversationPreferences: {
            level: ownParticipant.notificationLevel,
            mutedUntil: ownParticipant.notificationsMutedUntil,
          },
        })
        .from(notifications)
        .innerJoin(viewerAccess, sql`true`)
        .leftJoin(notificationPreferences, accountJoin(scope.userId))
        .leftJoin(notificationWorkspacePreferences, workspaceJoin(scope))
        .leftJoin(
          noticeEntity,
          and(
            eq(noticeEntity.organizationId, notifications.organizationId),
            eq(noticeEntity.entityId, notifications.entityId),
            isNull(noticeEntity.deletedAt),
          ),
        )
        .leftJoin(
          noticeContainer,
          and(
            eq(noticeContainer.organizationId, noticeEntity.organizationId),
            eq(noticeContainer.entityId, noticeEntity.accessEntityId),
            isNull(noticeContainer.deletedAt),
          ),
        )
        .leftJoin(
          noticeGrant,
          and(
            eq(noticeGrant.organizationId, noticeContainer.organizationId),
            eq(noticeGrant.entityId, noticeContainer.entityId),
            sql`${noticeGrant.actorEntityId} = "viewer_access"."permission_actor_id"`,
            sql`${noticeGrant.level} >= 'view'::permission_level`,
          ),
        )
        .leftJoin(
          sql`"disabled_types" AS "notice_disabled"`,
          sql`"notice_disabled"."entity_type" = ${noticeEntity.entityType}`,
        )
        .leftJoin(
          messagingMessages,
          and(isNull(notifications.entityId), eq(messagingMessages.id, notifications.messageId)),
        )
        .leftJoin(
          messagingConversations,
          eq(messagingConversations.id, messagingMessages.conversationId),
        )
        .leftJoin(
          ownParticipant,
          and(
            eq(ownParticipant.conversationId, messagingConversations.id),
            sql`${ownParticipant.actorEntityId} = "viewer_access"."permission_actor_id"`,
            isNull(ownParticipant.leftAt),
          ),
        )
        .leftJoin(
          entityActivity,
          and(
            inArray(notifications.kind, [
              "assignment",
              "update",
              "access_granted",
              "access_changed",
              "access_removed",
            ]),
            eq(entityActivity.organizationId, notifications.organizationId),
            eq(entityActivity.entityId, notifications.entityId),
            sql`${entityActivity.id}::text = ${notifications.eventKey}`,
          ),
        )
        .leftJoin(
          accessRequests,
          and(
            inArray(notifications.kind, ["access_requested", "access_denied", "access_granted"]),
            eq(accessRequests.organizationId, notifications.organizationId),
            eq(accessRequests.resourceEntityId, notifications.entityId),
            or(
              sql`${accessRequests.id}::text = ${notifications.eventKey}`,
              sql`${accessRequests.id}::text || ':decision' = ${notifications.eventKey}`,
            ),
          ),
        )
        .leftJoin(
          actor,
          eq(
            actor.entityId,
            sql`coalesce(${notifications.reactionActorEntityId},
              ${messagingMessages.authorActorEntityId}, ${entityActivity.actorEntityId},
              CASE WHEN ${notifications.kind} = 'access_requested'
                THEN ${accessRequests.requesterActorEntityId} ELSE ${accessRequests.decidedByActorEntityId} END)`,
          ),
        )
        .$dynamic();
      const rows = await joinActorProfile(notices, scope.organizationId, actor)
        .where(
          and(
            eq(notifications.organizationId, scope.organizationId),
            eq(notifications.recipientActorEntityId, ctx.scope.actorEntityId),
            unread ? isNull(notifications.readAt) : undefined,
            ids ? sql`${notifications.id} = ANY(${sql.param(ids)}::uuid[])` : undefined,
            boundary,
            or(
              and(
                isNotNull(notifications.entityId),
                or(
                  inArray(notifications.kind, accessNotificationKinds),
                  and(entityReadable, inArray(noticeEntity.entityType, contextEntityTypes)),
                ),
              ),
              and(
                isNull(notifications.entityId),
                isNotNull(messagingConversations.id),
                isNull(messagingMessages.deletedAt),
                conversationVisible,
              ),
            ),
          ),
        )
        .orderBy(desc(notifications.createdAt), desc(notifications.id))
        .limit(limit);
      const excerpts = await messageExcerpts(
        ctx,
        db,
        scope,
        rows.flatMap((row) =>
          row.messageId && row.conversationId && row.body !== null
            ? [{ id: row.messageId, body: row.body, conversationId: row.conversationId }]
            : [],
        ),
      );
      const account = toAccount(rows[0]?.accountPreferences);
      const workspace = toWorkspace(rows[0]?.workspacePreferences);
      const now = new Date();
      return rows.flatMap(
        ({
          title,
          entityType,
          location,
          conversationName,
          conversationKind,
          conversationPrivate,
          accountPreferences: _account,
          workspacePreferences: _workspace,
          conversationPreferences,
          accessLevel,
          ...row
        }) =>
          toFeedItem({
            ...row,
            accessLevel: permissionLevels.find((level) => level === accessLevel) ?? null,
            alert: shouldAlert({
              kind: row.kind,
              conversationKind: row.entityId ? null : conversationKind,
              conversation: toConversation(conversationPreferences),
              workspace,
              account,
              now,
            }),
            work: isRecordType(entityType) ? { title, entityType, location } : null,
            conversation:
              row.conversationId && conversationName && conversationKind
                ? {
                    name: conversationName,
                    kind: conversationKind,
                    private: conversationPrivate ?? true,
                    excerpt: excerpts.get(row.messageId!) ?? "",
                  }
                : null,
          }) ?? [],
      );
    },
    async markAllRead() {
      const results = await db.execute<{
        changed: boolean;
        conversationId: string | null;
        messageId: string | null;
        threadId: string | null;
      }>(sql`
        WITH updated AS (
          UPDATE ${notifications} SET read_at = now()
          WHERE ${notifications.organizationId} = ${scope.organizationId}
            AND ${notifications.recipientActorEntityId} = ${ctx.scope.actorEntityId}
            AND ${notifications.readAt} IS NULL
          RETURNING CASE WHEN ${notifications.kind} <> 'reaction'
            THEN ${notifications.messageId} END AS message_id
        ), newest AS (
          SELECT DISTINCT ON (${messagingMessages.conversationId}, ${messagingMessages.threadId})
            ${messagingMessages.conversationId} AS conversation_id,
            ${messagingMessages.id} AS message_id, ${messagingMessages.threadId} AS thread_id
          FROM ${messagingMessages}
          JOIN ${messagingConversations} ON ${messagingConversations.id} = ${messagingMessages.conversationId}
          WHERE ${messagingMessages.id} IN (SELECT message_id FROM updated)
            AND ${messagingMessages.deletedAt} IS NULL
            AND ${visibleConversations(db, scope)}
          ORDER BY ${messagingMessages.conversationId}, ${messagingMessages.threadId},
            ${messagingMessages.createdAt} DESC, ${messagingMessages.id} DESC
        )
        SELECT EXISTS (SELECT 1 FROM updated) AS changed,
          newest.conversation_id AS "conversationId", newest.message_id AS "messageId",
          newest.thread_id AS "threadId"
        FROM (SELECT 1) anchor LEFT JOIN newest ON true
      `);
      if (results[0]?.changed)
        effectsFor(db).hint({
          audience: realtimeKeys.user(scope.userId),
          domain: "notifications",
          scope: "read",
        });
      let moved = false;
      for (const row of results) {
        if (!row.conversationId || !row.messageId) continue;
        const position = await advanceReadPosition(
          db,
          scope,
          ctx.scope.actorEntityId,
          row.conversationId,
          row.messageId,
          { threadId: row.threadId ?? undefined },
        );
        moved ||= position?.moved ?? false;
      }
      if (moved)
        effectsFor(db).hint({
          audience: realtimeKeys.actor(scope.organizationId, ctx.scope.actorEntityId),
          domain: "messaging",
          scope: "read",
        });
    },
    /** Reads the caller's notifications about a record, as opening the record does. */
    async markEntityRead(entityId: string) {
      const updated = await db
        .update(notifications)
        .set({ readAt: sql`now()` })
        .where(
          and(
            eq(notifications.organizationId, scope.organizationId),
            eq(notifications.recipientActorEntityId, ctx.scope.actorEntityId),
            eq(notifications.entityId, entityId),
            isNull(notifications.readAt),
          ),
        )
        .returning({ id: notifications.id });
      if (updated.length)
        effectsFor(db).hint({
          audience: realtimeKeys.user(scope.userId),
          domain: "notifications",
          scope: "read",
        });
    },
  };
  return {
    ...service,
    ...createNotificationGroups(ctx, scope, (ids) =>
      service.list(undefined, { ids, limit: ids.length }),
    ),
  };
}

export function createFeedService(db: DatabaseExecutor, scope: SessionIdentity) {
  type Repository = ReturnType<typeof createFeedRepository>;
  const run = async <T>(work: (repository: Repository) => Promise<T>) => {
    const { context } = await workspaceContext(db, scope);
    return work(createFeedRepository(context, scope));
  };
  return {
    list: (...args: Parameters<Repository["list"]>) => run((repo) => repo.list(...args)),
    markAllRead: () => run((repo) => repo.markAllRead()),
    markEntityRead: (...args: Parameters<Repository["markEntityRead"]>) =>
      run((repo) => repo.markEntityRead(...args)),
    groups: (...args: Parameters<Repository["groups"]>) => run((repo) => repo.groups(...args)),
    groupEvents: (...args: Parameters<Repository["groupEvents"]>) =>
      run((repo) => repo.groupEvents(...args)),
    hasUnread: () => run((repo) => repo.hasUnread()),
    markGroupRead: (...args: Parameters<Repository["markGroupRead"]>) =>
      run((repo) => repo.markGroupRead(...args)),
  };
}
