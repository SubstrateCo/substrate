import type { FlagSnapshot } from "@substrate/contracts/feature-flags";

import { user } from "../authentication/schema";
import type { DatabaseExecutor } from "../executor";
import { member, organization } from "../organizations/schema";
import type { SessionIdentity } from "../session/identity";
import { featureFlags, flagAudit, memberFlags, organizationFlags } from "./schema";
import { and, desc, eq, isNull, sql } from "drizzle-orm";

export async function readFlags(
  db: DatabaseExecutor,
  identity: SessionIdentity,
): Promise<FlagSnapshot> {
  const rows = await db
    .select({
      key: featureFlags.key,
      enabled: sql<boolean>`coalesce(${memberFlags.enabled},${organizationFlags.enabled},${featureFlags.defaultEnabled})`,
    })
    .from(featureFlags)
    .leftJoin(
      organizationFlags,
      and(
        eq(organizationFlags.organizationId, identity.organizationId),
        eq(organizationFlags.flagKey, featureFlags.key),
      ),
    )
    .leftJoin(
      memberFlags,
      and(
        eq(memberFlags.organizationId, identity.organizationId),
        eq(memberFlags.userId, identity.userId),
        eq(memberFlags.flagKey, featureFlags.key),
      ),
    )
    .where(isNull(featureFlags.archivedAt));
  return Object.fromEntries(rows.map((row) => [row.key, row.enabled]));
}

export function listFlags(db: DatabaseExecutor) {
  return db
    .select({
      key: featureFlags.key,
      name: featureFlags.name,
      description: featureFlags.description,
      defaultEnabled: featureFlags.defaultEnabled,
      archivedAt: featureFlags.archivedAt,
      organizationCount: db.$count(
        organizationFlags,
        eq(organizationFlags.flagKey, featureFlags.key),
      ),
      memberCount: db.$count(memberFlags, eq(memberFlags.flagKey, featureFlags.key)),
    })
    .from(featureFlags)
    .orderBy(featureFlags.key);
}

export function flagMembers(db: DatabaseExecutor, organizationId: string) {
  return db
    .select({ id: user.id, name: user.name, email: user.email })
    .from(member)
    .innerJoin(user, eq(member.userId, user.id))
    .where(eq(member.organizationId, organizationId))
    .orderBy(user.name, user.id);
}

export async function flagDetail(db: DatabaseExecutor, key: string) {
  const [organizations, users, history] = await Promise.all([
    db
      .select({
        organizationId: organization.id,
        name: organization.name,
        slug: organization.slug,
        enabled: organizationFlags.enabled,
      })
      .from(organizationFlags)
      .innerJoin(organization, eq(organizationFlags.organizationId, organization.id))
      .where(eq(organizationFlags.flagKey, key))
      .orderBy(organization.name),
    db
      .select({
        organizationId: organization.id,
        slug: organization.slug,
        userId: user.id,
        email: user.email,
        enabled: memberFlags.enabled,
      })
      .from(memberFlags)
      .innerJoin(organization, eq(memberFlags.organizationId, organization.id))
      .innerJoin(user, eq(memberFlags.userId, user.id))
      .where(eq(memberFlags.flagKey, key))
      .orderBy(organization.name, user.email),
    db
      .select()
      .from(flagAudit)
      .where(eq(flagAudit.flagKey, key))
      .orderBy(desc(flagAudit.createdAt))
      .limit(50),
  ]);
  return { organizations, users, history };
}

export function organizationFlagValues(db: DatabaseExecutor, organizationId: string) {
  return db
    .select({ key: organizationFlags.flagKey, enabled: organizationFlags.enabled })
    .from(organizationFlags)
    .where(eq(organizationFlags.organizationId, organizationId));
}
