import { user } from "../authentication/schema";
import { entities } from "../entities/schema";
import { member } from "../organizations/schema";
import type { RepositoryContext } from "../repository-context";
import { workspaceContacts } from "./workspace";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";

/** The one email form used to store and match addresses: trimmed and lowercased. */
export function normalizeEmail(email: string) {
  return email.trim().toLowerCase();
}

export interface EmailContactMatch {
  entityId: string;
  displayName: string;
  /** The identifier as entered. */
  email: string;
  archivedAt: Date | null;
}

/**
 * Verified members and readable contacts of the context's organization with these emails, keyed
 * by normalized email. Each email maps to its oldest matching contact.
 */
export async function matchPeopleByEmail(ctx: RepositoryContext, emails: string[]) {
  const normalized = [...new Set(emails.map(normalizeEmail))].filter(Boolean);
  const members = new Set<string>();
  const matches = new Map<string, EmailContactMatch>();
  if (!normalized.length) return { members, contacts: matches };
  const org = ctx.scope.organizationId;
  const { contactIdentifiers, contacts } = workspaceContacts(org);
  const memberEmail = sql<string>`lower(${user.email})`;
  const memberRows = await ctx.db
    .selectDistinct({ email: memberEmail })
    .from(user)
    .innerJoin(member, eq(member.userId, user.id))
    .where(
      and(
        eq(member.organizationId, org),
        eq(user.emailVerified, true),
        inArray(memberEmail, normalized),
      ),
    );
  for (const row of memberRows) members.add(row.email);
  const contactRows = await ctx.db
    .select({
      normalizedEmail: contactIdentifiers.normalizedValue,
      email: contactIdentifiers.value,
      entityId: contacts.entityId,
      displayName: entities.title,
      archivedAt: entities.archivedAt,
    })
    .from(contactIdentifiers)
    .innerJoin(
      contacts,
      and(
        eq(contacts.organizationId, contactIdentifiers.organizationId),
        eq(contacts.entityId, contactIdentifiers.contactEntityId),
      ),
    )
    .innerJoin(
      entities,
      and(
        eq(entities.organizationId, contacts.organizationId),
        eq(entities.entityId, contacts.entityId),
        isNull(entities.deletedAt),
      ),
    )
    .where(
      and(
        eq(contactIdentifiers.organizationId, org),
        eq(contactIdentifiers.type, "email"),
        inArray(contactIdentifiers.normalizedValue, normalized),
        ctx.readable(contacts.entityId, "view", "contact"),
      ),
    )
    .orderBy(asc(entities.createdAt), asc(entities.entityId));
  for (const { normalizedEmail, ...match } of contactRows)
    if (normalizedEmail && !matches.has(normalizedEmail)) matches.set(normalizedEmail, match);
  return { members, contacts: matches };
}
