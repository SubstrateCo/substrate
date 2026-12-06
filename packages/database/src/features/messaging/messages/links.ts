import { joinActorProfile, joinedActorName } from "../../../core/actors/joined-profile";
import { actors } from "../../../core/actors/schema";
import type { SessionIdentity } from "../../../core/session/identity";
import type { MessagingReader, MessagingSessionResolver } from "../../../core/session/messaging";
import { AccessDeniedError } from "../../../errors";
import { visibleConversations } from "../access";
import { messagingConversations, messagingMessages } from "../schema";
import { and, desc, eq, exists, isNull, sql } from "drizzle-orm";

/** Source messages per page. Most pass the filter below, so a page is mostly link messages. */
const pageSize = 100;

/**
 * Bodies that can hold a recognized link: an http(s) scheme, localhost, a character reference
 * (which can encode any of these), or a dot that a host name continues, as in "example.org".
 * Prose dots end a sentence before a space or the end, so most plain messages fail it.
 */
const linkCandidate = "(http|localhost|&|[.\u3002\uff0e\uff61]\\S)";

export function linkOperations(
  scope: Readonly<SessionIdentity>,
  authenticate: MessagingSessionResolver,
  read: MessagingReader,
) {
  return {
    async listLinkSources(conversationId: string, options: { beforeMessageId?: string } = {}) {
      return read(async (db) => {
        await authenticate(db);
        const anchor = db.$with("link_anchor").as(
          db
            .select({ id: messagingMessages.id, at: messagingMessages.createdAt })
            .from(messagingMessages)
            .where(
              and(
                eq(messagingMessages.conversationId, conversationId),
                options.beforeMessageId
                  ? eq(messagingMessages.id, options.beforeMessageId)
                  : sql`false`,
              ),
            ),
        );
        const authorized = db.$with("link_conversation").as(
          db
            .select({ id: messagingConversations.id })
            .from(messagingConversations)
            .where(
              and(
                eq(messagingConversations.id, conversationId),
                visibleConversations(db, scope),
                options.beforeMessageId
                  ? exists(db.select({ id: anchor.id }).from(anchor))
                  : undefined,
              ),
            ),
        );
        const page = db.$with("link_messages").as(
          db
            .select({
              id: messagingMessages.id,
              threadId: messagingMessages.threadId,
              body: messagingMessages.body,
              authorActorEntityId: messagingMessages.authorActorEntityId,
              createdAt: messagingMessages.createdAt,
            })
            .from(messagingMessages)
            .where(
              and(
                eq(messagingMessages.conversationId, conversationId),
                exists(db.select({ id: authorized.id }).from(authorized)),
                isNull(messagingMessages.deletedAt),
                sql`${messagingMessages.body} ~* ${linkCandidate}`,
                options.beforeMessageId
                  ? sql`(${messagingMessages.createdAt}, ${messagingMessages.id}) < (select ${anchor.at}, ${anchor.id} from ${anchor})`
                  : undefined,
              ),
            )
            .orderBy(desc(messagingMessages.createdAt), desc(messagingMessages.id))
            .limit(pageSize + 1),
        );
        const query = db
          .with(anchor, authorized, page)
          .select({
            messageId: page.id,
            threadId: page.threadId,
            body: page.body,
            createdAt: page.createdAt,
            authorName: joinedActorName(),
          })
          .from(authorized)
          .leftJoin(page, sql`true`)
          .leftJoin(actors, eq(actors.entityId, page.authorActorEntityId))
          .$dynamic();
        const rows = await joinActorProfile(query, scope.organizationId).orderBy(
          desc(page.createdAt),
          desc(page.id),
        );
        if (!rows.length) throw new AccessDeniedError();
        const messages = rows.filter((row) => row.messageId !== null).slice(0, pageSize);
        return {
          items: messages.map((row) => ({
            messageId: row.messageId!,
            threadId: row.threadId,
            createdAt: row.createdAt!,
            authorName: row.authorName,
            body: row.body!,
          })),
          // Page by source messages, not by links, to keep each request bounded.
          nextCursor: rows.length > pageSize ? messages.at(-1)!.messageId : null,
        };
      });
    },
  };
}
