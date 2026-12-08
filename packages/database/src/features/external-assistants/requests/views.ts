import type { AgentAvatarCode } from "@substrate/contracts/agents";
import type {
  ExternalProvider,
  ExternalRequestView,
} from "@substrate/contracts/external-assistants";

import { actors } from "../../../core/actors/schema";
import { userAgents } from "../../../core/actors/user-agents.schema";
import type { DatabaseExecutor } from "../../../core/executor";
import type { SessionIdentity } from "../../../core/session/identity";
import { deletedTargets, requestDetails, requestHidden } from "../../agent-work/views";
import { visibleConversations } from "../../messaging/access";
import { conversationDisplayName } from "../../messaging/display-name";
import { messagingConversations } from "../../messaging/schema";
import { ownedExternalRequests } from "./decisions";
import { externalRequests } from "./requests.schema";
import { and, desc, eq, gt, or, sql, type SQL } from "drizzle-orm";

const iso = (value: Date | null) => value?.toISOString() ?? null;

/** Open for the owner's answer: pending and not expired. */
export const openExternalRequest = and(
  eq(externalRequests.status, "pending"),
  gt(externalRequests.expiresAt, sql`now()`),
);

/**
 * The owner's assistant requests, newest first, at most 100, with the agents' redaction rule
 * (`requestHidden`, `requestDetails`): a request in a conversation the owner cannot open shows
 * only its assistant and status, and a proposal that names a hidden conversation shows no action.
 * One statement.
 */
export async function externalRequestViews(
  db: DatabaseExecutor,
  identity: SessionIdentity,
  where: SQL | undefined,
): Promise<ExternalRequestView[]> {
  const viewer = { userId: identity.userId, organizationId: identity.organizationId };
  const targets = sql`jsonb_object_keys(coalesce(${externalRequests.targetBasis}->'conversations', '{}'::jsonb))`;
  const rows = await db
    .select({
      request: externalRequests,
      agent: {
        actorId: actors.entityId,
        name: userAgents.name,
        avatar: sql<AgentAvatarCode>`${userAgents.avatarCode}`,
        // A request's agent is of kind external, which has a provider.
        provider: sql<ExternalProvider>`${userAgents.provider}`,
      },
      conversationName: sql<
        string | null
      >`case when ${visibleConversations(db, viewer)} then ${conversationDisplayName(db, viewer)} end`,
      // The inner read shadows the joined conversation, so the visibility check reads its row.
      targetVisible: sql<boolean>`NOT EXISTS (
        SELECT 1 FROM ${targets} AS named(id) WHERE NOT EXISTS (${db
          .select({ id: messagingConversations.id })
          .from(messagingConversations)
          .where(
            and(
              sql`CAST(${messagingConversations.id} AS text) = named.id`,
              visibleConversations(db, viewer),
            ),
          )}))`,
      deletedRecordIds: deletedTargets(
        externalRequests.targetBasis,
        externalRequests.organizationId,
      ),
    })
    .from(externalRequests)
    .innerJoin(userAgents, eq(userAgents.id, externalRequests.assistantId))
    .innerJoin(
      actors,
      and(
        eq(actors.organizationId, externalRequests.organizationId),
        eq(actors.userAgentId, externalRequests.assistantId),
      ),
    )
    .leftJoin(
      messagingConversations,
      eq(messagingConversations.id, externalRequests.conversationId),
    )
    .where(and(ownedExternalRequests(identity), where))
    .orderBy(desc(externalRequests.createdAt), desc(externalRequests.id))
    .limit(100);
  const now = Date.now();
  return rows.map(({ request, agent, conversationName: name, targetVisible, deletedRecordIds }) => {
    const common = {
      source: "assistant" as const,
      id: request.id,
      assistantId: request.assistantId,
      agent,
      kind: request.kind,
      mode: "async" as const,
      // An expired request keeps its pending row: nothing runs on a timer.
      status:
        request.status === "pending" && request.expiresAt.getTime() <= now
          ? ("expired" as const)
          : request.status,
      createdAt: request.createdAt.toISOString(),
      resolvedAt: iso(request.decidedAt),
      expiresAt: request.expiresAt.toISOString(),
    };
    if (requestHidden(request, name)) return { ...common, place: { access: "hidden" as const } };
    return { ...common, ...requestDetails(request, name, targetVisible, deletedRecordIds) };
  });
}

/** The owner's open assistant requests, for Needs you. */
export const externalNeedsYou = (db: DatabaseExecutor, identity: SessionIdentity) =>
  externalRequestViews(db, identity, openExternalRequest);

/** The assistant requests shown in one conversation: open ones, and those of the last day. */
export const externalConversationRequests = (
  db: DatabaseExecutor,
  identity: SessionIdentity,
  conversationId: string,
) =>
  externalRequestViews(
    db,
    identity,
    and(
      eq(externalRequests.conversationId, conversationId),
      or(openExternalRequest, gt(externalRequests.createdAt, sql`now() - interval '1 day'`)),
    ),
  );
