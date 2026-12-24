import { realtimeKeys } from "@substrate/contracts/realtime";

import { AccessDeniedError, ConflictError, ValidationError } from "../../errors";
import { normalizeEmail } from "../contacts/email";
import { effectsFor } from "../effects";
import type { DatabaseExecutor } from "../executor";
import { organization } from "../organizations/schema";
import type { SessionIdentity } from "../session/identity";
import { workspaceContext } from "../session/workspace";
import { connectionMemberEmails, requireConnectionAdmin } from "./access";
import { connectionInboxCondition, connectionInvitationHints } from "./invitations";
import { connectionInvitations, organizationConnections } from "./schema";
import { and, desc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";

export function connectionRepository(db: DatabaseExecutor, scope: SessionIdentity) {
  return {
    async list() {
      if (scope.actorEntityId) throw new AccessDeniedError();
      const { admin } = await workspaceContext(db, scope);
      const connections = await db
        .select({
          id: organizationConnections.id,
          name: organization.name,
          partnerOrganizationId: organization.id,
          approval: organizationConnections.approval,
          disconnectedAt: organizationConnections.disconnectedAt,
        })
        .from(organizationConnections)
        .innerJoin(
          organization,
          eq(
            organization.id,
            sql`case when ${organizationConnections.organizationId} = ${scope.organizationId} then ${organizationConnections.partnerOrganizationId} else ${organizationConnections.organizationId} end`,
          ),
        )
        .where(
          and(
            eq(organizationConnections.approval, "active"),
            or(
              eq(organizationConnections.organizationId, scope.organizationId),
              eq(organizationConnections.partnerOrganizationId, scope.organizationId),
            ),
          ),
        );
      const invitations = admin
        ? await db
            .select({
              id: connectionInvitations.id,
              email: connectionInvitations.email,
              organizationName: organization.name,
              incoming: sql<boolean>`${connectionInvitations.organizationId} <> ${scope.organizationId}`,
              expiresAt: connectionInvitations.expiresAt,
              deliveredAt: connectionInvitations.deliveredAt,
              deliveryAttempts: connectionInvitations.deliveryAttempts,
            })
            .from(connectionInvitations)
            .innerJoin(organization, eq(organization.id, connectionInvitations.organizationId))
            .where(
              or(
                and(
                  eq(connectionInvitations.organizationId, scope.organizationId),
                  eq(connectionInvitations.status, "pending"),
                  gt(connectionInvitations.expiresAt, new Date()),
                ),
                connectionInboxCondition(scope),
              ),
            )
            .orderBy(desc(connectionInvitations.createdAt))
            .limit(100)
        : [];
      return { connections, invitations, admin };
    },
    async invite(email: string) {
      return db.transaction(async (tx) => {
        await requireConnectionAdmin(tx, scope);
        const address = normalizeEmail(email);
        const [totals] = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(connectionInvitations)
          .where(
            and(
              eq(connectionInvitations.organizationId, scope.organizationId),
              or(
                and(
                  eq(connectionInvitations.status, "pending"),
                  gt(connectionInvitations.expiresAt, new Date()),
                ),
                gt(connectionInvitations.createdAt, new Date(Date.now() - 3_600_000)),
              ),
            ),
          );
        if ((totals?.count ?? 0) >= 100)
          throw new ValidationError("Resolve pending invitations or try again in an hour.");
        await tx
          .update(connectionInvitations)
          .set({ status: "revoked" })
          .where(
            and(
              eq(connectionInvitations.organizationId, scope.organizationId),
              eq(connectionInvitations.email, address),
              eq(connectionInvitations.status, "pending"),
            ),
          );
        const [invite] = await tx
          .insert(connectionInvitations)
          .values({
            organizationId: scope.organizationId,
            inviterId: scope.userId,
            email: address,
            expiresAt: new Date(Date.now() + 7 * 86_400_000),
          })
          .returning();
        await connectionInvitationHints(tx, invite!);
        effectsFor(tx).mail("sharing");
        return { id: invite!.id };
      });
    },
    async revoke(id: string) {
      await requireConnectionAdmin(db, scope);
      const [invite] = await db
        .update(connectionInvitations)
        .set({ status: "revoked" })
        .where(
          and(
            eq(connectionInvitations.id, id),
            eq(connectionInvitations.organizationId, scope.organizationId),
            eq(connectionInvitations.status, "pending"),
          ),
        )
        .returning();
      if (!invite) throw new AccessDeniedError();
      await connectionInvitationHints(db, invite);
      return { revoked: true };
    },
    async disconnect(id: string) {
      await requireConnectionAdmin(db, scope);
      const [row] = await db
        .select()
        .from(organizationConnections)
        .where(
          and(
            eq(organizationConnections.id, id),
            eq(organizationConnections.approval, "active"),
            or(
              eq(organizationConnections.organizationId, scope.organizationId),
              eq(organizationConnections.partnerOrganizationId, scope.organizationId),
            ),
          ),
        );
      if (!row) throw new AccessDeniedError();
      const [changed] = await db
        .update(organizationConnections)
        .set({
          disconnectedAt: sql`clock_timestamp()`,
          version: sql`${organizationConnections.version} + 1`,
        })
        .where(
          and(
            eq(organizationConnections.id, id),
            eq(organizationConnections.version, row.version),
            isNull(organizationConnections.disconnectedAt),
          ),
        )
        .returning();
      if (!changed) throw new ConflictError("This connection changed. Try again.");
      await db
        .update(connectionInvitations)
        .set({ status: "revoked" })
        .where(
          and(
            eq(connectionInvitations.status, "pending"),
            or(
              and(
                eq(connectionInvitations.organizationId, row.organizationId),
                or(
                  eq(connectionInvitations.targetOrganizationId, row.partnerOrganizationId),
                  and(
                    isNull(connectionInvitations.targetOrganizationId),
                    inArray(
                      connectionInvitations.email,
                      connectionMemberEmails(db, row.partnerOrganizationId),
                    ),
                  ),
                ),
              ),
              and(
                eq(connectionInvitations.organizationId, row.partnerOrganizationId),
                or(
                  eq(connectionInvitations.targetOrganizationId, row.organizationId),
                  and(
                    isNull(connectionInvitations.targetOrganizationId),
                    inArray(
                      connectionInvitations.email,
                      connectionMemberEmails(db, row.organizationId),
                    ),
                  ),
                ),
              ),
            ),
          ),
        );
      for (const organizationId of [row.organizationId, row.partnerOrganizationId])
        effectsFor(db).hint({
          audience: realtimeKeys.organization(organizationId),
          domain: "access",
        });
      return { disconnected: true };
    },
  };
}
