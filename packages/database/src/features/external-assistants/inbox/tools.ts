import { mcpTools } from "@substrate/contracts/agent-tools/tools";
import type { InboxItem, InboxState } from "@substrate/contracts/external-assistants";
import type {
  ExternalToolInput,
  ExternalToolOutput,
} from "@substrate/contracts/external-assistants/tools";
import { realtimeKeys } from "@substrate/contracts/realtime";
import { recordTypes, type RecordType } from "@substrate/contracts/records";

import { externalAssistants } from "../../../core/actors/external-assistants.schema";
import { effectsFor } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import {
  AccessDeniedError,
  AppDisabledError,
  ConflictError,
  ValidationError,
} from "../../../errors";
import { chosenThread } from "../../mcp/execution/turn";
import { messageFiles } from "../../mcp/files";
import { mcpMessagingQueries } from "../../mcp/messaging/messaging";
import { replyConversation } from "../../mcp/messaging/publishing";
import { afterEntityCursor } from "../../mcp/pagination";
import { requireMessage } from "../../messaging/access";
import { sendMessageAs } from "../../messaging/messages/messages";
import type { ExternalAssistantIdentity } from "../identity/repository";
import { askOwner } from "../requests/requests";
import { decidedRequestContext } from "../requests/results";
import { subscriptionItemContext } from "../subscriptions/context";
import { externalInboxItems } from "./inbox.schema";
import { checkOwnerItem } from "./owner-item";
import { and, asc, desc, eq, gt, inArray, isNull, ne, sql } from "drizzle-orm";

type Row = typeof externalInboxItems.$inferSelect;

/** The most messages of a thread get_item_context returns: the largest page of read_thread. */
const threadCap = mcpTools.read_thread.input.shape.limit.unwrap().unwrap().maxValue ?? 100;

const openStates: InboxState[] = ["unhandled", "in_progress"];

const noTarget =
  "Set itemId to answer an inbox item, or to to post somewhere else. With both, the reply posts at to and marks the item handled.";

const revisionNeeded =
  "This item collects events. Pass expectedRevision from get_item_context, so that you do not miss an event.";

function revisionConflict(row: Row) {
  return new ConflictError(
    row.reason === "subscription"
      ? `New events joined this item (revision ${row.revision}). Read it again with get_item_context, then reply.`
      : `Item ${row.id} is at revision ${row.revision} with state ${row.state}. Read it again with get_item_context, then reply.`,
  );
}

const unavailable =
  "The source of this item is no longer available to you. Mark the item handled with acknowledge_item.";

function view(row: Row): InboxItem {
  return {
    id: row.id,
    reason: row.reason,
    state: row.state,
    revision: row.revision,
    source: row.sourceRef,
    createdAt: row.createdAt.toISOString(),
    handledAt: row.handledAt?.toISOString() ?? null,
  };
}

/** The read's result, or null when the reader can no longer open its source. */
async function unlessDenied<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof AccessDeniedError || error instanceof AppDisabledError) return null;
    throw error;
  }
}

/** The newest item of an assistant, for its signal. One read of the assistant index. */
export async function newestInboxItemId(db: DatabaseExecutor, assistantId: string) {
  const [row] = await db
    .select({ id: externalInboxItems.id })
    .from(externalInboxItems)
    .where(eq(externalInboxItems.assistantId, assistantId))
    .orderBy(desc(externalInboxItems.id))
    .limit(1);
  return row?.id ?? null;
}

/**
 * The inbox tools of an external assistant. `ctx` is the assistant actor's context in the
 * caller's transaction; the caller parses input and output and keeps the request ledger.
 */
export function externalInboxTools(ctx: RepositoryContext, assistant: ExternalAssistantIdentity) {
  const { db } = ctx;
  const identity: SessionIdentity = {
    userId: assistant.userId,
    organizationId: assistant.organizationId,
    actorEntityId: assistant.actorEntityId,
  };
  const own = (itemId: string) =>
    and(
      eq(externalInboxItems.id, itemId),
      eq(externalInboxItems.assistantId, assistant.assistantId),
    );

  async function loadItem(itemId: string) {
    const [row] = await db.select().from(externalInboxItems).where(own(itemId));
    if (!row)
      throw new ValidationError(
        `Item ${itemId} is not in your inbox. Call get_inbox for the IDs of your items.`,
      );
    return row;
  }

  /** Where a reply to a message item goes, when the assistant can still open the message. */
  async function messagePlace(messageId: string) {
    const found = await unlessDenied(() => requireMessage(db, identity, messageId));
    if (!found) return null;
    const { message } = found;
    return { conversationId: message.conversationId, threadId: message.threadId ?? message.id };
  }

  async function messageContext(messageId: string) {
    const thread = await unlessDenied(() =>
      mcpMessagingQueries(ctx, identity).readThread({ messageId, limit: threadCap }),
    );
    if (!thread) return { place: null, messages: [], instructions: unavailable, truncated: false };
    const messages = [thread.root, ...thread.replies.items].map(
      ({ id, author, body, createdAt, attachments }) => ({
        id,
        author,
        body,
        createdAt,
        attachments,
      }),
    );
    return {
      place: { conversationId: thread.conversationId, threadId: thread.root.id },
      messages,
      instructions: null,
      truncated: thread.replies.nextCursor !== null,
    };
  }

  async function recordContext(entityId: string) {
    const access = await unlessDenied(() => ctx.requireAccess(entityId, "view"));
    if (!access) return { record: null, instructions: unavailable };
    const { entity } = access;
    const type: RecordType = recordTypes[entity.entityType];
    const role = type.responsible?.label.toLowerCase() ?? "responsible actor";
    return {
      record: { entityId, type: entity.entityType, title: entity.title },
      instructions: `Your owner made you the ${role} of ${type.label.toLowerCase()} ${entityId}. Read the record, its parent and its linked messages, then carry out the work and keep other people's edits. Report the result or a blocking question with reply, with to.recordId set to this record and to.threadId set to a thread in its discussion. Then mark this item handled with acknowledge_item.`,
    };
  }

  /**
   * Where a reply posts, as an agent's reply: the `to` place, or the item's own thread, as a turn's.
   * topLevel posts a new top-level message there instead (the agents' `chosenThread`).
   */
  async function replyTarget(
    input: ExternalToolInput<"reply">,
    row: Row | null,
  ): Promise<{ conversationId: string; threadId: string | null }> {
    const topLevel = input.topLevel ?? false;
    if (input.to)
      return {
        conversationId: await replyConversation(ctx, input.to),
        threadId: chosenThread(input.to, topLevel),
      };
    const place = row?.sourceRef.messageId ? await messagePlace(row.sourceRef.messageId) : null;
    if (!place)
      throw new ValidationError(
        `Item ${row?.id} has no thread you can answer in. Post with to instead, with itemId and expectedRevision to mark the item handled.`,
      );
    return topLevel ? { conversationId: place.conversationId, threadId: null } : place;
  }

  /**
   * The item still has the revision the assistant read. A subscription item must name it: events
   * join an open item and bump its revision in the same statement, so a reply to an older
   * revision would mark events handled that the assistant never read.
   */
  function checkRevision(row: Row, expected: number | undefined) {
    if (expected === undefined) {
      if (row.reason === "subscription") throw new ValidationError(revisionNeeded);
      return;
    }
    if (row.revision !== expected) throw revisionConflict(row);
  }

  return {
    async get_inbox(
      input: ExternalToolInput<"get_inbox">,
    ): Promise<ExternalToolOutput<"get_inbox">> {
      const cursor = afterEntityCursor(ctx, "get_inbox", input);
      const rows = await db
        .select()
        .from(externalInboxItems)
        .where(
          and(
            eq(externalInboxItems.assistantId, assistant.assistantId),
            input.state === "all" ? undefined : inArray(externalInboxItems.state, openStates),
            cursor.value ? gt(externalInboxItems.id, cursor.value) : undefined,
          ),
        )
        .orderBy(asc(externalInboxItems.id))
        .limit(input.limit + 1);
      const items = rows.slice(0, input.limit);
      return {
        items: items.map(view),
        nextCursor: rows.length > input.limit ? cursor.next(items.at(-1)?.id) : null,
      };
    },

    async get_item_context(
      input: ExternalToolInput<"get_item_context">,
    ): Promise<ExternalToolOutput<"get_item_context">> {
      const row = await loadItem(input.itemId);
      if (row.reason === "subscription")
        return {
          item: view(row),
          ...(await subscriptionItemContext(ctx, assistant, row.sourceRef)),
        };
      const { messageId, entityId } = row.sourceRef;
      const context = messageId
        ? await messageContext(messageId)
        : { place: null, messages: [], instructions: null, truncated: false };
      // The owner's decision, with the thread of the question when it has one.
      if (row.reason === "approval_result" || row.reason === "answer") {
        const decided = await decidedRequestContext(db, assistant.assistantId, row.sourceRef);
        return {
          item: view(row),
          ...context,
          record: null,
          ...decided,
        };
      }
      const record =
        !messageId && entityId
          ? await recordContext(entityId)
          : { record: null, instructions: context.instructions };
      return { item: view(row), ...context, ...record };
    },

    async reply(input: ExternalToolInput<"reply">): Promise<ExternalToolOutput<"reply">> {
      if (!input.itemId && !input.to) throw new ValidationError(noTarget);
      const row = input.itemId ? await loadItem(input.itemId) : null;
      // Before anything is posted.
      if (row) checkRevision(row, input.expectedRevision);
      // What an agent's background turn may not do (publishingTools.reply): ask the owner, or
      // share files with the destination's readers. A post with to stays open to every item.
      // The question's origin is that item, as an agent's is its turn.
      const askingItemId = input.ask ? checkOwnerItem(row, "reply with ask") : null;
      if (input.attachments?.length) checkOwnerItem(row, "reply with attachments");
      const target = await replyTarget(input, row);
      const message = await sendMessageAs(
        ctx,
        identity,
        { actor: { entityId: assistant.actorEntityId, type: "agent" }, authorName: assistant.name },
        {
          conversationId: target.conversationId,
          threadId: target.threadId ?? undefined,
          body: input.body,
          requestId: input.requestId,
          // The executor claimed this request's ledger row, and a replay never reaches the handler.
          freshRequest: true,
          // Resolved and access-checked as an agent reply's, by explicit source only.
          attachmentSources: input.attachments?.length ? input.attachments : undefined,
        },
      );
      let handledItemId: string | null = null;
      if (row) {
        const expected = input.expectedRevision;
        // Guarded by the revision the check saw: an event that joined the item since then bumped
        // it in its own appending statement, so this changes no row. The error then rolls back
        // the posted message with the rest of the call.
        const [marked] = await db
          .update(externalInboxItems)
          .set({
            state: "handled",
            revision: sql`${externalInboxItems.revision} + 1`,
            handledAt: sql`now()`,
          })
          .where(
            and(
              own(row.id),
              ne(externalInboxItems.state, "handled"),
              expected === undefined ? undefined : eq(externalInboxItems.revision, expected),
            ),
          )
          .returning({ id: externalInboxItems.id });
        if (!marked && expected !== undefined) {
          const current = await loadItem(row.id);
          // Handled before, at this revision: nothing joined it.
          if (current.revision !== expected) throw revisionConflict(current);
        }
        handledItemId = marked?.id ?? null;
        // The first answered item proves the round trip. The owner's setup checklist shows it, so
        // that change, and only that one, tells the owner's clients.
        const [verified] = await db
          .update(externalAssistants)
          .set({ verifiedAt: sql`now()` })
          .where(
            and(
              eq(externalAssistants.userAgentId, assistant.assistantId),
              isNull(externalAssistants.verifiedAt),
            ),
          )
          .returning({ id: externalAssistants.userAgentId });
        if (verified)
          effectsFor(db).hint({ audience: realtimeKeys.user(assistant.userId), domain: "agents" });
      }
      // One question for the owner, shown under this reply. The answer comes as an answer item.
      const questionId =
        input.ask && askingItemId
          ? await askOwner(
              ctx,
              assistant,
              input.ask,
              {
                conversationId: message.conversationId,
                threadId: message.threadId,
                anchorMessageId: message.id,
              },
              askingItemId,
            )
          : null;
      return {
        messageId: message.id,
        conversationId: message.conversationId,
        threadId: message.threadId,
        createdAt: message.createdAt.toISOString(),
        handledItemId,
        questionId,
        // Read only for a reply with files: one without them costs no statement.
        attachments: input.attachments?.length
          ? ((await messageFiles(db, [message.id])).get(message.id) ?? [])
          : [],
      };
    },

    async acknowledge_item(
      input: ExternalToolInput<"acknowledge_item">,
    ): Promise<ExternalToolOutput<"acknowledge_item">> {
      const handled = input.state === "handled";
      // Compared in the update itself. An event that joins a subscription item bumps its revision
      // in the appending statement, so a stale revision changes no row and no event is lost.
      const [changed] = await db
        .update(externalInboxItems)
        .set({
          state: input.state,
          revision: sql`${externalInboxItems.revision} + 1`,
          handledAt: handled ? sql`now()` : null,
        })
        .where(
          and(
            own(input.itemId),
            eq(externalInboxItems.revision, input.expectedRevision),
            handled
              ? ne(externalInboxItems.state, "handled")
              : eq(externalInboxItems.state, "unhandled"),
          ),
        )
        .returning();
      if (changed) return { item: view(changed) };
      const current = await loadItem(input.itemId);
      if (current.revision !== input.expectedRevision)
        throw new ConflictError(
          `Item ${current.id} is at revision ${current.revision} with state ${current.state}. Read it again with get_inbox, then retry with expectedRevision ${current.revision} if the change still applies.`,
        );
      // A repeated call finds the state it asked for.
      if (current.state === input.state) return { item: view(current) };
      throw new ConflictError(
        `Item ${current.id} is already handled (revision ${current.revision}). A handled item cannot move back to in_progress.`,
      );
    },
  };
}
