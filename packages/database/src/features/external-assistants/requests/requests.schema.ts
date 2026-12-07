import type {
  AgentRequestPayload,
  AgentRequestResponse,
  ProposalAction,
  ProposalOutcome,
  ProposalTargetBasis,
} from "@substrate/contracts/agent-work";
import type {
  ExternalRequestKind,
  ExternalRequestStatus,
} from "@substrate/contracts/external-assistants";

import { externalAssistants } from "../../../core/actors/external-assistants.schema";
import { idColumn } from "../../../core/ids";
import { organization } from "../../../core/organizations/schema";
import { messagingConversations, messagingMessages } from "../../messaging/schema";
import { externalInboxItems } from "../inbox/inbox.schema";
import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * What an external assistant asks of its owner: a call that waits for approval (`proposal`), or a
 * question under its reply (`question`). The owner decides in the app; the decision reaches the
 * assistant as an inbox item. Status changes only through the request machine's events.
 */
export const externalRequests = pgTable(
  "external_requests",
  {
    id: idColumn(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    assistantId: uuid("assistant_id").notNull(),
    /** The assistant's owner, who alone decides. Kept for the owner's list and attention. */
    ownerUserId: text("owner_user_id").notNull(),
    kind: text("kind").$type<ExternalRequestKind>().notNull(),
    status: text("status").$type<ExternalRequestStatus>().notNull().default("pending"),
    /** What the owner sees: the proposal's summary, or the question with its options. */
    payload: jsonb("payload").$type<AgentRequestPayload>().notNull(),
    /** A proposal's exact call, its hash and the state of what it names when it was proposed. */
    proposedAction: jsonb("proposed_action").$type<ProposalAction>(),
    actionHash: text("action_hash"),
    targetBasis: jsonb("target_basis").$type<ProposalTargetBasis>(),
    /** Where the request shows: the assistant's message that asked a question, in its thread. */
    conversationId: uuid("conversation_id").references(() => messagingConversations.id, {
      onDelete: "cascade",
    }),
    threadId: uuid("thread_id"),
    anchorMessageId: uuid("anchor_message_id"),
    /** The inbox item the assistant answered when it asked, if any. */
    sourceItemId: uuid("source_item_id").references(() => externalInboxItems.id, {
      onDelete: "set null",
    }),
    /** The owner's answer to a question. */
    response: jsonb("response").$type<AgentRequestResponse>(),
    /** What an approved or declined proposal did. */
    outcome: jsonb("outcome").$type<ProposalOutcome>(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    // The owner is the assistant's owner; the request goes with the assistant.
    foreignKey({
      name: "external_requests_assistant_fk",
      columns: [table.ownerUserId, table.assistantId],
      foreignColumns: [externalAssistants.userId, externalAssistants.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "external_requests_anchor_fk",
      columns: [table.conversationId, table.anchorMessageId],
      foreignColumns: [messagingMessages.conversationId, messagingMessages.id],
    })
      .onDelete("cascade")
      .onUpdate("cascade"),
    foreignKey({
      name: "external_requests_thread_fk",
      columns: [table.conversationId, table.threadId],
      foreignColumns: [messagingMessages.conversationId, messagingMessages.id],
    })
      .onDelete("cascade")
      .onUpdate("cascade"),
    check(
      "external_requests_proposal_check",
      sql`(${table.kind} = 'proposal') = (${table.proposedAction} IS NOT NULL AND ${table.actionHash} IS NOT NULL AND ${table.targetBasis} IS NOT NULL)`,
    ),
    check(
      "external_requests_place_check",
      sql`${table.conversationId} IS NOT NULL OR (${table.anchorMessageId} IS NULL AND ${table.threadId} IS NULL)`,
    ),
    // Needs you and attention: the owner's open requests in a workspace, newest first.
    index("external_requests_owner_idx").on(
      table.ownerUserId,
      table.organizationId,
      table.status,
      table.createdAt,
    ),
    // The pending cap per assistant, and cancelling an assistant's requests when it is turned off.
    index("external_requests_assistant_idx").on(table.assistantId, table.status),
    // The requests shown in a conversation's threads.
    index("external_requests_conversation_idx").on(table.conversationId, table.createdAt),
    // Message deletes and thread moves find the requests on one message through these keys.
    index("external_requests_anchor_idx")
      .on(table.anchorMessageId)
      .where(sql`${table.anchorMessageId} IS NOT NULL`),
    index("external_requests_thread_idx")
      .on(table.threadId)
      .where(sql`${table.threadId} IS NOT NULL`),
  ],
);
