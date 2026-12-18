import type { McpInput, McpOutput } from "@substrate/contracts/agent-tools/tools";

import { joinActorAccount } from "../../../core/actors/joined-profile";
import { actors } from "../../../core/actors/schema";
import { userAgents } from "../../../core/actors/user-agents.schema";
import { user } from "../../../core/authentication/schema";
import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { AccessDeniedError } from "../../../errors";
import { requireMessage, visibleConversations, liveAgentMember } from "../../messaging/access";
import { activeChannel } from "../../messaging/channel-record";
import { conversationDisplayName } from "../../messaging/display-name";
import { joinSettler, settlerSelection } from "../../messaging/messages/settler";
import {
  messagingConversations,
  messagingMessages,
  messagingParticipants,
} from "../../messaging/schema";
import { placements } from "../../messaging/sidebar/sidebar-store";
import { messageFiles } from "../files";
import { excerpt, iso } from "../formatting";
import { newest, newestFirstPagination, olderThan, pagination, position } from "../pagination";
import { recordsOfMessages } from "../records/links";
import { authorSelection } from "./authors";
import { settledOf } from "./settled";
import { findSidebarOwner } from "./sidebar";
import { and, asc, desc, eq, isNull, sql, type SQL } from "drizzle-orm";

export function mcpMessagingQueries(ctx: RepositoryContext, identity: SessionIdentity) {
  const { db, scope } = ctx;
  const replies = (rest: SQL = sql``) =>
    sql`from ${messagingMessages} r where r.conversation_id = ${messagingMessages.conversationId} and r.thread_id = ${messagingMessages.id} ${rest}`;
  const replyCount = sql<number>`(select count(*)::int ${replies()})`;
  const lastReplyAt = sql<string | null>`(select max(r.created_at)::text ${replies()})`;
  return {
    async listConversations(input: McpInput<"list_conversations">) {
      const state = input.state ?? "active";
      const lifecycle = state === "archived" ? sql`NOT (${activeChannel()})` : activeChannel();
      const p = newestFirstPagination(scope, "list_conversations", input);
      const lastActivity = sql<Date | null>`(select max(m.created_at) from ${messagingMessages} m where m.conversation_id = ${messagingConversations.id})`;
      const activeAt = newest(sql`coalesce(${lastActivity}, ${messagingConversations.createdAt})`);
      const rows = await db
        .select({
          id: messagingConversations.id,
          kind: messagingConversations.kind,
          archived: sql<boolean>`NOT (${activeChannel()})`,
          name: conversationDisplayName(db, {
            userId: identity.userId,
            excludeActorId: scope.actorEntityId,
          }),
          lastActivityAt: lastActivity,
          at: activeAt,
        })
        .from(messagingConversations)
        .where(
          and(
            visibleConversations(db, identity),
            state === "all" ? undefined : lifecycle,
            input.kind ? eq(messagingConversations.kind, input.kind) : undefined,
            input.activeSince
              ? sql`${lastActivity} >= ${input.activeSince}::timestamptz`
              : undefined,
            olderThan(p, activeAt, messagingConversations.id),
          ),
        )
        .orderBy(desc(activeAt), desc(messagingConversations.id))
        .limit(p.take);
      const page = p.page(rows, position);
      const owner = await findSidebarOwner(db, identity);
      const sections = owner
        ? await placements(
            db,
            owner,
            page.items.map((row) => row.id),
          )
        : new Map<string, { id: string; name: string }>();
      return {
        items: page.items.map((row) => ({
          id: row.id,
          kind: row.kind,
          archived: row.archived,
          name: row.name,
          lastActivityAt: row.lastActivityAt ? iso(row.lastActivityAt) : null,
          sidebarSection: sections.get(row.id) ?? null,
        })),
        nextCursor: page.nextCursor,
      };
    },
    async readConversation(input: McpInput<"read_conversation">) {
      const [conversation] = await db
        .select({ id: messagingConversations.id })
        .from(messagingConversations)
        .where(
          and(
            eq(messagingConversations.id, input.conversationId),
            visibleConversations(db, identity),
          ),
        );
      if (!conversation) throw new AccessDeniedError();
      const p = newestFirstPagination(scope, "read_conversation", input);
      const bounds = (column: SQL) =>
        sql.join(
          [
            input.since ? sql`${column} >= ${input.since}::timestamptz` : undefined,
            input.until ? sql`${column} < ${input.until}::timestamptz` : undefined,
          ].filter((part) => part !== undefined),
          sql` and `,
        );
      const windowed = Boolean(input.since || input.until);
      const posted = windowed ? bounds(sql`${messagingMessages.createdAt}`) : sql`true`;
      const replyInWindow = sql<
        string | null
      >`(select max(r.created_at) ${replies(windowed ? sql`and ${bounds(sql`r.created_at`)}` : sql``)})`;
      const activity = newest(
        windowed
          ? sql`greatest(case when ${posted} then ${messagingMessages.createdAt} end, ${replyInWindow}::timestamptz)`
          : sql`greatest(${messagingMessages.createdAt}, ${lastReplyAt}::timestamptz)`,
      );
      const rows = await joinSettler(
        db
          .select({
            id: messagingMessages.id,
            author: authorSelection(identity.userId),
            body: sql<string>`case when ${messagingMessages.deletedAt} is not null then 'Message deleted' else ${messagingMessages.body} end`,
            createdAt: messagingMessages.createdAt,
            replyCount,
            lastReplyAt,
            posted: sql<boolean>`${posted}`,
            at: activity,
            ...settlerSelection(identity.userId),
          })
          .from(messagingMessages)
          .innerJoin(actors, eq(actors.entityId, messagingMessages.authorActorEntityId))
          .leftJoin(user, eq(user.id, actors.userId))
          .leftJoin(userAgents, eq(userAgents.id, actors.userAgentId))
          .$dynamic(),
      )
        .where(
          and(
            eq(messagingMessages.conversationId, input.conversationId),
            sql`${messagingMessages.threadId} is null`,
            input.settled === undefined
              ? undefined
              : sql`(${messagingMessages.settledAt} is not null) = ${input.settled}`,
            input.deleted === undefined
              ? undefined
              : sql`(${messagingMessages.deletedAt} is not null) = ${input.deleted}`,
            windowed ? sql`(${posted} or ${replyInWindow} is not null)` : undefined,
            olderThan(p, activity, messagingMessages.id),
          ),
        )
        .orderBy(desc(activity), desc(messagingMessages.id))
        .limit(p.take);
      const page = p.page(rows, position);
      const ids = page.items.map((row) => row.id);
      const [records, files] = await Promise.all([
        recordsOfMessages(ctx, ids),
        messageFiles(db, ids),
      ]);
      return {
        items: page.items.map((item): McpOutput<"read_conversation">["items"][number] => {
          const { body, posted, at: _at, id, author, createdAt, replyCount, lastReplyAt } = item;
          return {
            id,
            author,
            replyCount,
            ...excerpt(body),
            createdAt: iso(createdAt),
            lastReplyAt: lastReplyAt ? iso(lastReplyAt) : null,
            includedBecause: posted ? "posted" : "thread_activity",
            settled: settledOf(item),
            records: records.get(id) ?? [],
            attachments: files.get(id) ?? [],
          };
        }),
        nextCursor: page.nextCursor,
      };
    },
    async readThread(input: McpInput<"read_thread">): Promise<McpOutput<"read_thread">> {
      const { message } = await requireMessage(db, identity, input.messageId);
      const rootId = message.threadId ?? message.id;
      const thread = { ...input, messageId: rootId };
      const p = pagination(scope, "read_thread", thread);
      const columns = {
        id: messagingMessages.id,
        author: authorSelection(identity.userId),
        body: sql<string>`case when ${messagingMessages.deletedAt} is not null then 'Message deleted' else ${messagingMessages.body} end`,
        createdAt: messagingMessages.createdAt,
      };
      const authored = () =>
        joinActorAccount(
          db
            .select(columns)
            .from(messagingMessages)
            .innerJoin(actors, eq(actors.entityId, messagingMessages.authorActorEntityId))
            .$dynamic(),
        );
      const inConversation = eq(messagingMessages.conversationId, message.conversationId);
      const [rootRow] = await joinActorAccount(
        joinSettler(
          db
            .select({ ...columns, ...settlerSelection(identity.userId) })
            .from(messagingMessages)
            .innerJoin(actors, eq(actors.entityId, messagingMessages.authorActorEntityId))
            .$dynamic(),
        ),
      ).where(and(inConversation, eq(messagingMessages.id, rootId)));
      if (!rootRow) throw new AccessDeniedError();
      const { id, author, body, createdAt } = rootRow;
      const root = { id, author, body, createdAt };
      const rows = await authored()
        .where(
          and(
            inConversation,
            eq(messagingMessages.threadId, rootId),
            input.since
              ? sql`${messagingMessages.createdAt} >= ${input.since}::timestamptz`
              : undefined,
            input.until
              ? sql`${messagingMessages.createdAt} < ${input.until}::timestamptz`
              : undefined,
            input.deleted === undefined
              ? undefined
              : sql`(${messagingMessages.deletedAt} is not null) = ${input.deleted}`,
          ),
        )
        .orderBy(asc(messagingMessages.createdAt), asc(messagingMessages.id))
        .offset(p.offset)
        .limit(p.take);
      const ids = [root.id, ...rows.slice(0, input.limit).map((row) => row.id)];
      const [records, files] = await Promise.all([
        recordsOfMessages(ctx, ids),
        messageFiles(db, ids),
      ]);
      const format = (row: typeof root) => ({
        ...row,
        createdAt: iso(row.createdAt),
        records: records.get(row.id) ?? [],
        attachments: files.get(row.id) ?? [],
      });
      return {
        conversationId: message.conversationId,
        teammates: await db
          .select({
            actorId: actors.entityId,
            name: userAgents.name,
            hasHome: sql<boolean>`${userAgents.homeDeviceId} is not null`,
          })
          .from(actors)
          .innerJoin(userAgents, eq(userAgents.id, actors.userAgentId))
          .innerJoin(
            messagingParticipants,
            eq(messagingParticipants.actorEntityId, actors.entityId),
          )
          .where(
            and(
              eq(userAgents.userId, identity.userId),
              eq(actors.organizationId, scope.organizationId),
              eq(userAgents.enabled, true),
              isNull(userAgents.deletedAt),
              liveAgentMember(message.conversationId),
            ),
          )
          .orderBy(userAgents.name, actors.entityId)
          .limit(32),
        root: { ...format(root), settled: settledOf(rootRow) },
        replies: p.page(rows.map(format)),
      };
    },
  };
}
