import { user } from "../authentication/schema";
import { entities } from "../entities/schema";
import type { DatabaseExecutor } from "../executor";
import type { ActorScope } from "../repository-context";
import { activeActorCondition, visibleActorCondition } from "./access";
import { actorDisplayName } from "./display-name";
import { actors } from "./schema";
import { and, eq, inArray, isNull } from "drizzle-orm";

/** The people of the workspace, or only those among `ids`. */
export function workspacePeople(db: DatabaseExecutor, scope: ActorScope, ids?: string[]) {
  return db
    .select({
      entityId: actors.entityId,
      name: actorDisplayName(),
      email: user.email,
      image: user.image,
    })
    .from(actors)
    .innerJoin(user, eq(user.id, actors.userId))
    .innerJoin(
      entities,
      and(
        eq(entities.organizationId, actors.organizationId),
        eq(entities.entityId, actors.entityId),
      ),
    )
    .where(
      and(
        eq(actors.organizationId, scope.organizationId),
        ids ? inArray(actors.entityId, ids) : undefined,
        eq(actors.type, "human"),
        activeActorCondition(),
        visibleActorCondition(scope),
        isNull(entities.deletedAt),
      ),
    );
}
