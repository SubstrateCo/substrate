import { realtimeKeys } from "@substrate/contracts/realtime";

import { AccessDeniedError, ValidationError } from "../../errors";
import { user } from "../authentication/schema";
import { requireVerifiedUser } from "../authentication/verified-user";
import { effectsFor } from "../effects";
import type { DatabaseExecutor } from "../executor";
import { isOrganizationAdmin } from "../organizations/roles";
import { organization } from "../organizations/schema";
import type { SessionIdentity } from "../session/identity";
import { workspaceContext } from "../session/workspace";
import { organizationPair, requireConnectionAdmin } from "./access";
import { connectionInvitations, organizationConnections } from "./schema";
import { and, eq, gt, isNull, lt, ne, or, sql } from "drizzle-orm";
import type { SelectedFields } from "drizzle-orm/pg-core";

export async function connectionInvitationHints(
  db: DatabaseExecutor,
  invite: typeof connectionInvitations.$inferSelect,
) {
  const effects = effectsFor(db);
  effects.hint({ audience: realtimeKeys.organization(invite.organizationId), domain: "access" });
  if (invite.targetOrganizationId)
    effects.hint({
      audience: realtimeKeys.organization(invite.targetOrganizationId),
      domain: "access",
    });
  const people = await db.select({ id: user.id }).from(user).where(eq(user.email, invite.email));
  for (const person of people)
    effects.hint({ audience: realtimeKeys.user(person.id), domain: "access" });
}

async function recipient(
  db: DatabaseExecutor,
  userId: string,
  invite: typeof connectionInvitations.$inferSelect,
) {
  const person = await requireVerifiedUser(db, userId);
  if (
    invite.targetOrganizationId &&
    (await isOrganizationAdmin(db, userId, invite.targetOrganizationId))
  )
    return person;
  if (invite.recipientUserId ? person.id !== invite.recipientUserId : person.email !== invite.email)
    throw new AccessDeniedError();
  return person;
}

export async function readConnectionInvitation(db: DatabaseExecutor, userId: string, id: string) {
  const [invite] = await db
    .select()
    .from(connectionInvitations)
    .where(eq(connectionInvitations.id, id));
  if (!invite) return null;
  await recipient(db, userId, invite);
  const [host] = await db
    .select({ name: organization.name })
    .from(organization)
    .where(eq(organization.id, invite.organizationId));
  if (!host) throw new AccessDeniedError();
  return {
    id: invite.id,
    name: null,
    kind: "connection" as const,
    hostName: host!.name,
    email: invite.email,
    purpose: "organization" as const,
    status: invite.status,
    expiresAt: invite.expiresAt,
    hostOrganizationId: invite.organizationId,
    conversationId: null,
    targetOrganizationId: invite.targetOrganizationId,
    approvalRequested: !!invite.recipientUserId,
  };
}

export async function acceptConnectionInvitation(
  db: DatabaseExecutor,
  scope: SessionIdentity,
  id: string,
) {
  return db.transaction(async (tx) => {
    const { admin } = await workspaceContext(tx, scope);
    if (scope.actorEntityId) throw new AccessDeniedError();
    const [invite] = await tx
      .select()
      .from(connectionInvitations)
      .where(eq(connectionInvitations.id, id));
    if (!invite) throw new AccessDeniedError();
    const person = await recipient(tx, scope.userId, invite);
    if (invite.targetOrganizationId && invite.targetOrganizationId !== scope.organizationId)
      throw new AccessDeniedError();
    if (invite.organizationId === scope.organizationId)
      throw new ValidationError("Choose your partner workspace, not the inviting workspace.");
    if (invite.status === "accepted" && invite.targetOrganizationId === scope.organizationId) {
      const [connection] = await tx
        .select()
        .from(organizationConnections)
        .where(
          and(
            eq(
              organizationConnections.organizationId,
              organizationPair(invite.organizationId, scope.organizationId).organizationId,
            ),
            eq(
              organizationConnections.partnerOrganizationId,
              organizationPair(invite.organizationId, scope.organizationId).partnerOrganizationId,
            ),
            isNull(organizationConnections.disconnectedAt),
            eq(organizationConnections.approval, "active"),
          ),
        );
      if (!connection)
        throw new ValidationError("This invitation no longer connects these workspaces.");
      return {
        status: "accepted" as const,
        organizationId: scope.organizationId,
        conversationId: null,
      };
    }
    if (invite.status !== "pending" || invite.expiresAt <= new Date())
      throw new ValidationError("This invitation is no longer available.");
    await requireConnectionAdmin(tx, {
      userId: invite.inviterId,
      organizationId: invite.organizationId,
    });
    const pending = and(
      eq(connectionInvitations.id, id),
      eq(connectionInvitations.status, "pending"),
      invite.targetOrganizationId
        ? eq(connectionInvitations.targetOrganizationId, scope.organizationId)
        : isNull(connectionInvitations.targetOrganizationId),
    );
    if (!admin) {
      const [requested] = await tx
        .update(connectionInvitations)
        .set({
          targetOrganizationId: scope.organizationId,
          recipientUserId: person.id,
        })
        .where(pending)
        .returning();
      if (!requested) throw new ValidationError("This invitation changed. Try again.");
      await connectionInvitationHints(tx, requested);
      return {
        status: "approval-required" as const,
        organizationId: scope.organizationId,
        conversationId: null,
      };
    }
    const [accepted] = await tx
      .update(connectionInvitations)
      .set({
        status: "accepted",
        targetOrganizationId: scope.organizationId,
        recipientUserId: invite.recipientUserId ?? person.id,
      })
      .where(pending)
      .returning();
    if (!accepted) throw new ValidationError("This invitation changed. Try again.");
    const [connected] = await tx
      .insert(organizationConnections)
      .values({
        ...organizationPair(invite.organizationId, scope.organizationId),
        approval: "active",
        approvedBy: scope.userId,
      })
      .onConflictDoUpdate({
        target: [
          organizationConnections.organizationId,
          organizationConnections.partnerOrganizationId,
        ],
        set: {
          approval: "active",
          approvedBy: scope.userId,
          disconnectedAt: null,
          version: sql`${organizationConnections.version} + 1`,
        },
        setWhere: or(
          isNull(organizationConnections.disconnectedAt),
          lt(organizationConnections.disconnectedAt, invite.createdAt),
        ),
      })
      .returning();
    if (!connected)
      throw new ValidationError("A new connection invitation is required after disconnecting.");
    await connectionInvitationHints(tx, accepted);
    return {
      status: "accepted" as const,
      organizationId: scope.organizationId,
      conversationId: null,
    };
  });
}

export async function declineConnectionInvitation(
  db: DatabaseExecutor,
  userId: string,
  id: string,
) {
  return db.transaction(async (tx) => {
    const [invite] = await tx
      .select()
      .from(connectionInvitations)
      .where(eq(connectionInvitations.id, id));
    if (!invite) throw new AccessDeniedError();
    await recipient(tx, userId, invite);
    const [declined] = await tx
      .update(connectionInvitations)
      .set({ status: "declined" })
      .where(
        and(
          eq(connectionInvitations.id, id),
          eq(connectionInvitations.status, "pending"),
          gt(connectionInvitations.expiresAt, new Date()),
        ),
      )
      .returning();
    if (!declined) throw new ValidationError("This invitation is no longer available.");
    await connectionInvitationHints(tx, declined);
    return { declined: true };
  });
}

/**
 * Requests from other workspaces to connect with the scope's workspace, as its connection list
 * shows them. Only the workspace's admins can act on them, so callers check that first.
 */
export function incomingConnectionRequests<T extends SelectedFields>(
  db: DatabaseExecutor,
  scope: SessionIdentity,
  fields: T,
) {
  return db
    .select({ ...fields, id: connectionInvitations.id })
    .from(connectionInvitations)
    .innerJoin(organization, eq(organization.id, connectionInvitations.organizationId))
    .where(
      and(
        ne(connectionInvitations.organizationId, scope.organizationId),
        connectionInboxCondition(scope),
      ),
    );
}

export function connectionInboxCondition(scope: SessionIdentity) {
  return and(
    eq(connectionInvitations.status, "pending"),
    gt(connectionInvitations.expiresAt, new Date()),
    or(
      eq(connectionInvitations.targetOrganizationId, scope.organizationId),
      eq(
        connectionInvitations.email,
        sql`(select ${user.email} from ${user} where ${user.id} = ${scope.userId})`,
      ),
    ),
  );
}
