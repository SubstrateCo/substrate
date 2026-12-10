import type { AppId } from "@substrate/contracts/apps";
import { recordTypes, type EntityType } from "@substrate/contracts/records";

import { actors } from "../../../core/actors/schema";
import { userAgents } from "../../../core/actors/user-agents.schema";
import type {
  AnalyticsEvent,
  MessageAnalyticsFact,
  MessageAnalyticsProperties,
} from "../../../core/analytics";
import { entities } from "../../../core/entities/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import { liveApprovedParticipant } from "../access";
import { messagingConversations, messagingParticipants } from "../schema";
import { and, eq, sql } from "drizzle-orm";

const coreMessageApps: Partial<Record<EntityType, AppId>> = {
  contact: "contacts",
  company: "contacts",
  contact_interaction: "interactions",
  file: "files",
  file_folder: "files",
  actor: "agents",
};

export function messageAppId(subjectType: EntityType | null): AppId {
  return subjectType
    ? (recordTypes[subjectType].apps[0] ?? coreMessageApps[subjectType] ?? "messages")
    : "messages";
}

/** A post-commit read: never awaited by the mutation or used to authorize anything. */
export async function resolveMessageAnalytics(
  db: DatabaseExecutor,
  fact: MessageAnalyticsFact,
): Promise<AnalyticsEvent | undefined> {
  const { message } = fact;
  const participantOrganizations = db
    .selectDistinct({ organizationId: messagingParticipants.organizationId })
    .from(messagingParticipants)
    .innerJoin(
      messagingConversations,
      eq(messagingConversations.id, messagingParticipants.conversationId),
    )
    .where(
      and(
        eq(messagingParticipants.conversationId, message.conversationId),
        liveApprovedParticipant(db),
      ),
    );
  const [author] = await db
    .select({
      type: actors.type,
      userId: actors.userId,
      agentId: actors.userAgentId,
      ownerUserId: userAgents.userId,
      subjectType: entities.entityType,
      organizationIds: sql<string[]>`ARRAY(${participantOrganizations})`,
    })
    .from(actors)
    .leftJoin(userAgents, eq(userAgents.id, actors.userAgentId))
    .leftJoin(
      entities,
      message.subjectEntityId
        ? and(
            eq(entities.entityId, message.subjectEntityId),
            eq(entities.organizationId, message.conversationOrganizationId),
          )
        : sql`false`,
    )
    .where(
      and(
        eq(actors.entityId, message.authorActorEntityId),
        eq(actors.organizationId, fact.organizationId),
      ),
    );
  if (!author) return undefined;
  const userId = author.type === "agent" ? author.ownerUserId : author.userId;
  if (!userId) return undefined;
  const organizationIds = [
    ...new Set([
      fact.organizationId,
      message.conversationOrganizationId,
      ...author.organizationIds,
    ]),
  ].sort();
  const common = {
    id: fact.id,
    timestamp: fact.timestamp,
    organizationId: fact.organizationId,
    userId,
  };
  const properties: MessageAnalyticsProperties = {
    message_id: message.id,
    conversation_id: message.conversationId,
    conversation_organization_id: message.conversationOrganizationId,
    is_cross_org: organizationIds.length > 1,
    organization_ids: organizationIds,
    conversation_type: message.conversationType,
    channel_type: message.conversationType,
    is_private: message.private,
    message_context: messageAppId(author.subjectType),
    subject_entity_type: author.subjectType,
    is_thread_reply: message.threadId !== null,
    sender_type: author.type,
    agent_id: author.agentId,
    turn_id: message.originTurnId,
    is_system_message: message.system,
  };
  const references = {
    has_agent_reference: message.referencedAgentIds.length > 0,
    referenced_agent_count: message.referencedAgentIds.length,
    referenced_agent_ids: message.referencedAgentIds,
  };
  switch (fact.event) {
    case "message_sent":
      return {
        ...common,
        event: fact.event,
        properties: { ...properties, ...references, attachment_count: message.attachmentCount },
      };
    case "message_edited":
      return { ...common, event: fact.event, properties: { ...properties, ...references } };
    case "message_deleted":
      return { ...common, event: fact.event, properties };
  }
}
