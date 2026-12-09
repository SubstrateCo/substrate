import type { ActivityActor } from "@substrate/contracts/activity";

import { actors } from "../../../core/actors/schema";
import { userAgents } from "../../../core/actors/user-agents.schema";
import { user } from "../../../core/authentication/schema";
import { deletableAuthorCondition } from "../../../core/contacts/access";
import { participantsOf } from "../../../core/contacts/interactions/participants";
import type { RepositoryContext } from "../../../core/repository-context";
import { crmActorView, joinCrmActorPerson } from "../../crm/activity/actor-views";
import { and, eq, inArray, sql } from "drizzle-orm";

async function authorViews(context: RepositoryContext, ids: string[]) {
  const views = new Map<string, Pick<ActivityActor, "type" | "displayName" | "avatar">>();
  const deletable = new Set<string>();
  if (!ids.length) return { views, deletable };
  const rows = await joinCrmActorPerson(
    context.db
      .select({
        id: actors.entityId,
        type: actors.type,
        personName: user.name,
        agentName: userAgents.name,
        agentAvatar: userAgents.avatarCode,
        deletable: sql<boolean>`${deletableAuthorCondition(context, actors.entityId)}`,
      })
      .from(actors)
      .$dynamic(),
  ).where(
    and(
      eq(actors.organizationId, context.scope.organizationId),
      inArray(actors.entityId, [...new Set(ids)]),
    ),
  );
  for (const row of rows) {
    views.set(row.id, crmActorView(row.type, row.personName, row.agentName, row.agentAvatar));
    if (row.deletable) deletable.add(row.id);
  }
  return { views, deletable };
}

/**
 * Interactions as people read them: their readable participants by name, a safe label for the
 * author, and whether the actor may delete each one.
 */
export async function presentInteractions<
  T extends { entityId: string; createdByActorEntityId: string },
>(context: RepositoryContext, rows: T[]) {
  const { views, deletable } = await authorViews(
    context,
    rows.map((row) => row.createdByActorEntityId),
  );
  const participants = await participantsOf(
    context,
    rows.map((row) => row.entityId),
  );
  return rows.map(({ createdByActorEntityId, ...row }) => ({
    ...row,
    participants: participants.get(row.entityId) ?? [],
    actor: views.get(createdByActorEntityId) ?? {
      type: "human" as const,
      displayName: "Former member",
    },
    canDelete: deletable.has(createdByActorEntityId),
  }));
}

export async function presentInteraction<
  T extends { entityId: string; createdByActorEntityId: string },
>(context: RepositoryContext, row: T) {
  return (await presentInteractions(context, [row]))[0]!;
}
