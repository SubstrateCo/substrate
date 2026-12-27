import { actors } from "../../../../core/actors/schema";
import type { DatabaseExecutor } from "../../../../core/executor";
import { messagingConversations, messagingParticipants } from "../../schema";
import { and, desc, eq, isNull } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

export function directMessageKey(
  organizationId: string,
  actorIds: [string, string],
  kind: "dm" | "agent_dm" = "dm",
) {
  return JSON.stringify([kind, organizationId, ...[...actorIds].sort()]);
}

/** The viewer's DM with a person, for the profile shortcut. A read, so it takes no lock. */
export async function directConversationId(
  db: DatabaseExecutor,
  organizationId: string,
  viewerActorEntityId: string,
  userId: string,
) {
  const viewer = alias(messagingParticipants, "viewer");
  const target = alias(messagingParticipants, "target");
  const targetActor = alias(actors, "target_actor");
  const [row] = await db
    .select({ id: messagingConversations.id })
    .from(messagingConversations)
    .innerJoin(
      viewer,
      and(
        eq(viewer.conversationId, messagingConversations.id),
        eq(viewer.actorEntityId, viewerActorEntityId),
        isNull(viewer.leftAt),
      ),
    )
    .innerJoin(
      target,
      and(eq(target.conversationId, messagingConversations.id), isNull(target.leftAt)),
    )
    .innerJoin(
      targetActor,
      and(eq(targetActor.entityId, target.actorEntityId), eq(targetActor.userId, userId)),
    )
    .where(
      and(
        eq(messagingConversations.kind, "dm"),
        eq(messagingConversations.organizationId, organizationId),
      ),
    )
    .orderBy(desc(messagingConversations.createdAt))
    .limit(1);
  return row?.id ?? null;
}
