import { actors } from "../actors/schema";
import type { DatabaseExecutor } from "../executor";
import { member } from "./schema";
import { and, eq, inArray, sql, type SQLWrapper } from "drizzle-orm";

// Better Auth stores several roles as a comma-separated list. Owners and admins are super users.
export function adminRoleCondition(role: SQLWrapper) {
  return sql`string_to_array(${role}, ',') && ARRAY['owner', 'admin']`;
}

/** The human actors of the organizations' owners and admins, as hint audiences need them. */
export function humanAdminActors(db: DatabaseExecutor, organizationIds: string[]) {
  return db
    .select({
      organizationId: actors.organizationId,
      actorId: actors.entityId,
      userId: member.userId,
    })
    .from(member)
    .innerJoin(
      actors,
      and(
        eq(actors.organizationId, member.organizationId),
        eq(actors.userId, member.userId),
        eq(actors.type, "human"),
      ),
    )
    .where(and(inArray(member.organizationId, organizationIds), adminRoleCondition(member.role)));
}

export async function isOrganizationAdmin(
  db: DatabaseExecutor,
  userId: string,
  organizationId: string,
) {
  const [row] = await db
    .select({ id: member.id })
    .from(member)
    .where(
      and(
        eq(member.userId, userId),
        eq(member.organizationId, organizationId),
        adminRoleCondition(member.role),
      ),
    );
  return !!row;
}
