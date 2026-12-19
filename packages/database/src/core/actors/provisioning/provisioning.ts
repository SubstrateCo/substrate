import type { AgentKind } from "@substrate/contracts/agents";
import { newId } from "@substrate/contracts/ids";

import { AccessDeniedError, ValidationError, violatedConstraint } from "../../../errors";
import { rootEntityValues } from "../../entities/identity";
import { entities } from "../../entities/schema";
import type { DatabaseExecutor } from "../../executor";
import { member } from "../../organizations/schema";
import { entityGrants } from "../../permissions/schema";
import { actors } from "../schema";
import { userAgents } from "../user-agents.schema";
import { and, eq, inArray, isNull } from "drizzle-orm";

type ActorInput = { organizationId: string } & (
  | { type: "human"; userId: string }
  | { type: "agent"; userAgentId?: string }
);

async function isMember(tx: DatabaseExecutor, input: { organizationId: string; userId: string }) {
  const [membership] = await tx
    .select()
    .from(member)
    .where(and(eq(member.organizationId, input.organizationId), eq(member.userId, input.userId)));
  return membership !== undefined;
}

export function createActor(db: DatabaseExecutor, input: ActorInput) {
  return db.transaction(async (tx) => {
    if (input.type === "human" && !(await isMember(tx, input)))
      throw new ValidationError("Human actors require organization membership.");
    const [entity] = await tx
      .insert(entities)
      .values(rootEntityValues(input.organizationId, "actor"))
      .returning();
    const [actor] = await tx
      .insert(actors)
      .values({
        entityId: entity!.entityId,
        organizationId: input.organizationId,
        type: input.type,
        userId: input.type === "human" ? input.userId : null,
        userAgentId: input.type === "agent" ? input.userAgentId : null,
      })
      .returning();
    if (input.type === "human") {
      await tx.insert(entityGrants).values({
        organizationId: input.organizationId,
        entityId: actor!.entityId,
        actorEntityId: actor!.entityId,
        level: "owner",
      });
    }
    return actor!;
  });
}

async function createOrReadHumanActor(
  db: DatabaseExecutor,
  input: { organizationId: string; userId: string },
) {
  try {
    return await createActor(db, { ...input, type: "human" });
  } catch (error) {
    if (
      !(error instanceof Error) ||
      violatedConstraint(error) !== "actors_organization_user_unique"
    )
      throw error;
    const [existing] = await db
      .select()
      .from(actors)
      .where(and(eq(actors.organizationId, input.organizationId), eq(actors.userId, input.userId)));
    if (!existing) throw error;
    return existing;
  }
}

/**
 * The agent's actor, which `createAgent` creates with it. Only its owner, while a member, reads it.
 * `kind` limits it to agents of that kind.
 */
export async function userAgentActor(
  db: DatabaseExecutor,
  input: { organizationId: string; userId: string; userAgentId: string; kind?: AgentKind },
) {
  const [existing] = await db
    .select({ actor: actors })
    .from(actors)
    .innerJoin(
      userAgents,
      and(
        eq(userAgents.id, actors.userAgentId),
        eq(userAgents.organizationId, actors.organizationId),
        eq(userAgents.userId, input.userId),
        eq(userAgents.enabled, true),
        isNull(userAgents.deletedAt),
        input.kind ? eq(userAgents.kind, input.kind) : undefined,
      ),
    )
    .innerJoin(
      member,
      and(eq(member.organizationId, actors.organizationId), eq(member.userId, input.userId)),
    )
    .where(
      and(
        eq(actors.organizationId, input.organizationId),
        eq(actors.userAgentId, input.userAgentId),
      ),
    );
  if (!existing) throw new AccessDeniedError();
  return existing.actor;
}

export function ensureHumanActor(
  db: DatabaseExecutor,
  input: { organizationId: string; userId: string },
) {
  return db.transaction(async (tx) => {
    if (!(await isMember(tx, input)))
      throw new ValidationError("Human actors require organization membership.");
    const [existing] = await tx
      .select()
      .from(actors)
      .where(and(eq(actors.organizationId, input.organizationId), eq(actors.userId, input.userId)));
    return existing ?? createOrReadHumanActor(tx, input);
  });
}

async function insertMissingHumanActors(
  tx: DatabaseExecutor,
  organizationId: string,
  userIds: string[],
) {
  const rows = userIds.map((userId) => ({
    entityId: newId(),
    organizationId,
    type: "human" as const,
    userId,
  }));
  await tx
    .insert(entities)
    .values(rows.map((row) => rootEntityValues(organizationId, "actor", row.entityId)));
  const created = await tx.insert(actors).values(rows).onConflictDoNothing().returning();
  const kept = new Set(created.map((actor) => actor.entityId));
  const unused = rows.flatMap((row) => (kept.has(row.entityId) ? [] : [row.entityId]));
  if (unused.length)
    await tx
      .delete(entities)
      .where(and(eq(entities.organizationId, organizationId), inArray(entities.entityId, unused)));
  if (created.length)
    await tx.insert(entityGrants).values(
      created.map((actor) => ({
        organizationId,
        entityId: actor.entityId,
        actorEntityId: actor.entityId,
        level: "owner" as const,
      })),
    );
  return { created, raced: unused.length > 0 };
}

export function ensureHumanActors(
  db: DatabaseExecutor,
  input: { organizationId: string; userIds: string[] },
) {
  const userIds = [...new Set(input.userIds)].sort();
  if (!userIds.length) return Promise.resolve([]);
  return db.transaction(async (tx) => {
    const memberships = await tx
      .select({ userId: member.userId })
      .from(member)
      .where(and(eq(member.organizationId, input.organizationId), inArray(member.userId, userIds)));
    const members = new Set(memberships.map((membership) => membership.userId));
    if (userIds.some((userId) => !members.has(userId)))
      throw new ValidationError("Human actors require organization membership.");
    const identity = and(
      eq(actors.organizationId, input.organizationId),
      inArray(actors.userId, userIds),
    );
    const existing = await tx.select().from(actors).where(identity);
    const found = new Set(existing.map((actor) => actor.userId));
    const missing = userIds.filter((userId) => !found.has(userId));
    if (!missing.length) return existing;
    const { created, raced } = await insertMissingHumanActors(tx, input.organizationId, missing);
    return raced ? tx.select().from(actors).where(identity) : [...existing, ...created];
  });
}

/** The owner's enabled agents in this organization, by actor. Membership is required. */
export async function ownedAgentActors(
  db: DatabaseExecutor,
  input: { organizationId: string; userId: string },
) {
  const rows = await db
    .select({ membership: member.id, actor: actors })
    .from(member)
    .leftJoin(
      userAgents,
      and(
        eq(userAgents.userId, member.userId),
        eq(userAgents.organizationId, member.organizationId),
        eq(userAgents.enabled, true),
        isNull(userAgents.deletedAt),
      ),
    )
    .leftJoin(
      actors,
      and(eq(actors.organizationId, member.organizationId), eq(actors.userAgentId, userAgents.id)),
    )
    .where(and(eq(member.organizationId, input.organizationId), eq(member.userId, input.userId)))
    .orderBy(userAgents.id);
  if (!rows.length) throw new AccessDeniedError();
  return rows.flatMap((row) => (row.actor ? [row.actor] : []));
}
