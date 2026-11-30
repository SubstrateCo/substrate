import type { RepositoryContext } from "../repository-context";
import { contacts } from "./schema";
import { and, eq } from "drizzle-orm";

export const archivedContactMessage = "Restore the archived record first.";

/** When the contact was archived, or null for an active or unknown contact. */
export async function contactArchivedAt(ctx: RepositoryContext, contactEntityId: string) {
  const [row] = await ctx.db
    .select({ archivedAt: contacts.archivedAt })
    .from(contacts)
    .where(
      and(
        eq(contacts.organizationId, ctx.scope.organizationId),
        eq(contacts.entityId, contactEntityId),
      ),
    );
  return row?.archivedAt ?? null;
}
