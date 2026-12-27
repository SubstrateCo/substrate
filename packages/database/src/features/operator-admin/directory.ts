import type { OperatorDirectoryUser, OperatorUserStatus } from "@substrate/contracts/operator";

import { user } from "../../core/authentication/schema";
import type { DatabaseExecutor } from "../../core/executor";
import { member, organization } from "../../core/organizations/schema";
import { and, asc, count, desc, eq, ilike, inArray, or, sql, type SQL } from "drizzle-orm";

const operatorPageSize = 25;
const contains = (value: string) => `%${value.replace(/[\\%_]/g, "\\$&")}%`;

export async function operatorOrganizations(db: DatabaseExecutor, query: string, offset: number) {
  const where = query
    ? or(
        ilike(organization.name, contains(query)),
        ilike(organization.slug, contains(query)),
        eq(organization.id, query),
      )
    : undefined;
  const organizations = await db
    .select({
      id: organization.id,
      name: organization.name,
      slug: organization.slug,
    })
    .from(organization)
    .where(where)
    .orderBy(
      ...(query
        ? [desc(sql`${organization.id} = ${query} OR ${organization.slug} = ${query}`)]
        : []),
      asc(organization.name),
      asc(organization.id),
    )
    .limit(operatorPageSize)
    .offset(offset);
  const [total] = await db.select({ count: count() }).from(organization).where(where);
  return { organizations, total: total!.count, offset, limit: operatorPageSize };
}

async function directoryUsers(
  db: DatabaseExecutor,
  query: string,
  offset: number,
  id?: string,
  status: OperatorUserStatus = "all",
) {
  let where: SQL | undefined;
  if (id) where = eq(user.id, id);
  else if (query)
    where = or(
      ilike(user.name, contains(query)),
      ilike(user.email, contains(query)),
      eq(user.id, query),
    );
  if (status !== "all")
    where = and(
      where,
      status === "banned" ? eq(user.banned, true) : sql`coalesce(${user.banned}, false) = false`,
    );
  const rows = await db
    .select({
      id: user.id,
      name: user.name,
      email: user.email,
      banned: user.banned,
      banReason: user.banReason,
    })
    .from(user)
    .where(where)
    .orderBy(asc(user.name), asc(user.id))
    .limit(operatorPageSize)
    .offset(offset);
  const memberships = rows.length
    ? await db
        .select({
          userId: member.userId,
          organizationId: organization.id,
          name: organization.name,
          role: member.role,
        })
        .from(member)
        .innerJoin(organization, eq(organization.id, member.organizationId))
        .where(
          inArray(
            member.userId,
            rows.map((row) => row.id),
          ),
        )
        .orderBy(asc(organization.name), asc(organization.id))
    : [];
  const users: OperatorDirectoryUser[] = rows.map((row) => ({
    ...row,
    banned: Boolean(row.banned),
    memberships: memberships
      .filter((membership) => membership.userId === row.id)
      .map(({ organizationId, name, role }) => ({ organizationId, name, role })),
  }));
  const [total] = await db.select({ count: count() }).from(user).where(where);
  return { users, total: total!.count, offset, limit: operatorPageSize };
}

export const operatorUsers = (
  db: DatabaseExecutor,
  query: string,
  offset: number,
  status: OperatorUserStatus = "all",
) => directoryUsers(db, query, offset, undefined, status);

export async function operatorUser(db: DatabaseExecutor, id: string) {
  return (await directoryUsers(db, "", 0, id)).users.at(0) ?? null;
}

export async function operatorOrganizationImpact(db: DatabaseExecutor, id: string) {
  const rows = await db.execute<{
    id: string;
    name: string;
    slug: string;
    members: number;
    records: number;
    agents: number;
    files: number;
  }>(sql`
    SELECT o.id, o.name, o.slug,
      (SELECT count(*)::int FROM member WHERE organization_id = o.id) AS members,
      (SELECT count(*)::int FROM entities WHERE organization_id = o.id AND entity_type <> 'actor') AS records,
      (SELECT count(*)::int FROM user_agents WHERE organization_id = o.id) AS agents,
      (SELECT count(*)::int FROM stored_files WHERE organization_id = o.id) AS files
    FROM organization o WHERE o.id = ${id}`);
  return rows.at(0) ?? null;
}
