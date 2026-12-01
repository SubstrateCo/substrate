import { AccessDeniedError, ConflictError } from "../../errors";
import { user } from "../authentication/schema";
import type { DatabaseExecutor } from "../executor";
import { adminRoleCondition } from "../organizations/roles";
import { member } from "../organizations/schema";
import type { SessionIdentity } from "../session/identity";
import { workspaceContext } from "../session/workspace";
import { organizationConnections } from "./schema";
import { and, asc, eq, isNull, sql, type SQLWrapper } from "drizzle-orm";

export function organizationPair(a: string, b: string) {
  return Buffer.compare(Buffer.from(a), Buffer.from(b)) < 0
    ? { organizationId: a, partnerOrganizationId: b }
    : { organizationId: b, partnerOrganizationId: a };
}

export function connectedOrganizations(
  a: string | SQLWrapper,
  b: string | SQLWrapper,
  approved = true,
) {
  return and(
    eq(
      organizationConnections.organizationId,
      sql`least(${a}::text COLLATE "C", ${b}::text COLLATE "C")`,
    ),
    eq(
      organizationConnections.partnerOrganizationId,
      sql`greatest(${a}::text COLLATE "C", ${b}::text COLLATE "C")`,
    ),
    isNull(organizationConnections.disconnectedAt),
    approved ? eq(organizationConnections.approval, "active") : undefined,
  );
}

export async function requireConnectionAdmin(db: DatabaseExecutor, scope: SessionIdentity) {
  if (scope.actorEntityId || !(await workspaceContext(db, scope)).admin)
    throw new AccessDeniedError();
}

export async function connectionPartnerEmail(db: DatabaseExecutor, organizationId: string) {
  const [admin] = await db
    .select({ email: user.email })
    .from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .where(
      and(
        eq(member.organizationId, organizationId),
        adminRoleCondition(member.role),
        eq(user.emailVerified, true),
      ),
    )
    .orderBy(asc(member.createdAt))
    .limit(1);
  return admin?.email;
}

export function connectionMemberEmails(db: DatabaseExecutor, organizationId: string) {
  return db
    .select({ email: user.email })
    .from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .where(eq(member.organizationId, organizationId));
}

/** Claims the pair so disconnect and new shares cannot cross in flight. */
export async function claimConnection(db: DatabaseExecutor, a: string, b: string, approved = true) {
  const [row] = await db
    .select()
    .from(organizationConnections)
    .where(connectedOrganizations(a, b, approved));
  if (!row) throw new AccessDeniedError();
  const [claimed] = await db
    .update(organizationConnections)
    .set({ version: sql`${organizationConnections.version} + 1` })
    .where(
      and(
        eq(organizationConnections.id, row.id),
        eq(organizationConnections.version, row.version),
        isNull(organizationConnections.disconnectedAt),
      ),
    )
    .returning();
  if (!claimed) throw new ConflictError("This connection changed. Try again.");
  return claimed;
}
