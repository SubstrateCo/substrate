import { user } from "../authentication/schema";
import type { DatabaseExecutor } from "../executor";
import { invitation, member, organization } from "./schema";
import { and, eq, gt, notExists, sql } from "drizzle-orm";
import type { SelectedFields } from "drizzle-orm/pg-core";

/**
 * Pending, unexpired workspace invitations to the user's verified email, for workspaces the user
 * has not joined yet.
 */
export function pendingWorkspaceInvitations<T extends SelectedFields>(
  db: DatabaseExecutor,
  userId: string,
  fields: T,
) {
  return db
    .select({ ...fields, id: invitation.id })
    .from(invitation)
    .innerJoin(
      user,
      and(eq(user.id, userId), eq(user.emailVerified, true), eq(user.email, invitation.email)),
    )
    .innerJoin(organization, eq(organization.id, invitation.organizationId))
    .where(
      and(
        eq(invitation.status, "pending"),
        gt(invitation.expiresAt, sql`now()`),
        notExists(
          db
            .select({ id: member.id })
            .from(member)
            .where(
              and(eq(member.organizationId, invitation.organizationId), eq(member.userId, userId)),
            ),
        ),
      ),
    );
}
