import { AccessDeniedError } from "../../../errors";
import type { RepositoryContext } from "../../repository-context";
import { contactProjections } from "../objects";
import { contactHeader, contactHeaderOn } from "../record";
import { workspaceContacts } from "../workspace";
import { and, asc, eq } from "drizzle-orm";

export async function readContactProfile(ctx: RepositoryContext, contactId: string) {
  const { contacts } = workspaceContacts(ctx.scope.organizationId);
  const [profile] = await ctx.db
    .select(contactProjections(ctx.scope.organizationId).full)
    .from(contacts)
    .innerJoin(contactHeader, contactHeaderOn(contacts))
    .where(
      and(
        eq(contacts.organizationId, ctx.scope.organizationId),
        eq(contacts.entityId, contactId),
        ctx.readable(contacts.entityId, "view", "contact"),
      ),
    );
  if (!profile) throw new AccessDeniedError();
  return profile;
}

export function contactDetailRows(ctx: RepositoryContext, contactId: string) {
  const { contactIdentifiers, contactAddresses, contactUrls } = workspaceContacts(
    ctx.scope.organizationId,
  );
  const owned = (table: typeof contactIdentifiers | typeof contactAddresses | typeof contactUrls) =>
    and(eq(table.organizationId, ctx.scope.organizationId), eq(table.contactEntityId, contactId));
  return {
    identifiers: () =>
      ctx.db
        .select()
        .from(contactIdentifiers)
        .where(owned(contactIdentifiers))
        .orderBy(asc(contactIdentifiers.id)),
    addresses: () =>
      ctx.db
        .select()
        .from(contactAddresses)
        .where(owned(contactAddresses))
        .orderBy(asc(contactAddresses.id)),
    urls: () =>
      ctx.db.select().from(contactUrls).where(owned(contactUrls)).orderBy(asc(contactUrls.id)),
  };
}
