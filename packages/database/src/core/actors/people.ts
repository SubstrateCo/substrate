import { AccessDeniedError, ValidationError } from "../../errors";
import { user } from "../authentication/schema";
import { headerOn } from "../entities/header";
import { entities } from "../entities/schema";
import type { DatabaseExecutor } from "../executor";
import type { ActorScope, RepositoryContext } from "../repository-context";
import { containsText } from "../search/matching";
import { activeActorCondition, visibleActorCondition } from "./access";
import { actorDisplayName } from "./display-name";
import { actors } from "./schema";
import { and, eq, inArray, isNull } from "drizzle-orm";

/** People fields store workspace actor IDs. Only display names participate in search. */
export async function searchRelationPeople(
  ctx: RepositoryContext,
  input: { query: string; limit: number },
): Promise<{ entityId: string; title: string }[]> {
  const { limit } = input;
  if (!Number.isInteger(limit) || limit < 1 || limit > 50)
    throw new ValidationError("Limit must be an integer from 1 to 50.");
  const viewer = await ctx.requireActiveActor();
  if (viewer.type !== "human") throw new AccessDeniedError();
  const query = input.query.trim();
  return ctx.db
    .select({ entityId: actors.entityId, title: user.name })
    .from(actors)
    .innerJoin(user, eq(user.id, actors.userId))
    .innerJoin(entities, headerOn(entities, actors))
    .where(
      and(
        eq(actors.organizationId, ctx.scope.organizationId),
        eq(actors.type, "human"),
        activeActorCondition(),
        isNull(entities.deletedAt),
        query ? containsText(user.name, query) : undefined,
      ),
    )
    .orderBy(user.name, actors.entityId)
    .limit(limit);
}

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
