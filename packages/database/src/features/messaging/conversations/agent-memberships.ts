import { actors } from "../../../core/actors/schema";
import { effectsFor } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import { membershipHints } from "../../realtime/routing";
import { messagingParticipants } from "../schema";
import { endParticipation } from "./members";
import { and, eq, inArray, isNull } from "drizzle-orm";

export async function endAgentParticipations(db: DatabaseExecutor, userAgentId: string) {
  const ended = await endParticipation(
    db,
    and(
      eq(messagingParticipants.actorType, "agent"),
      isNull(messagingParticipants.leftAt),
      inArray(
        messagingParticipants.actorEntityId,
        db.select({ id: actors.entityId }).from(actors).where(eq(actors.userAgentId, userAgentId)),
      ),
    ),
  );
  for (const participant of ended)
    for (const hint of membershipHints({
      id: participant.conversationId,
      organizationId: participant.organizationId,
    }))
      effectsFor(db).hint(hint);
}
