import type { DatabaseExecutor } from "../executor";
import { organization } from "../organizations/schema";
import { connectionInvitationHints } from "./invitations";
import { connectionInvitations } from "./schema";
import { and, eq, sql } from "drizzle-orm";

export async function claimConnectionMail(db: DatabaseExecutor) {
  const [row] = await db.execute<{
    id: string;
    email: string;
    attempt: number;
    name: null;
    organizationName: string;
    connection: true;
  }>(sql`
    WITH candidate AS (
      SELECT ${connectionInvitations.id} AS id, ${organization.name} AS organization_name
      FROM ${connectionInvitations}
      JOIN ${organization} ON ${organization.id} = ${connectionInvitations.organizationId}
      WHERE ${connectionInvitations.status} = 'pending'
        AND ${connectionInvitations.recipientUserId} IS NULL
        AND ${connectionInvitations.deliveredAt} IS NULL
        AND ${connectionInvitations.deliveryAttempts} < 5
        AND ${connectionInvitations.nextDeliveryAt} <= now()
        AND ${connectionInvitations.expiresAt} > now()
      ORDER BY ${connectionInvitations.createdAt}
      FOR UPDATE OF ${connectionInvitations} SKIP LOCKED LIMIT 1
    )
    UPDATE ${connectionInvitations}
    SET delivery_attempts = ${connectionInvitations.deliveryAttempts} + 1,
      next_delivery_at = now() + interval '5 minutes'
    FROM candidate WHERE ${connectionInvitations.id} = candidate.id
    RETURNING ${connectionInvitations.id} AS id, ${connectionInvitations.email} AS email,
      ${connectionInvitations.deliveryAttempts} AS attempt, NULL AS name,
      candidate.organization_name AS "organizationName", true AS connection
  `);
  return row ?? null;
}

/** How long a failed invitation email waits before its next attempt. */
export const mailRetryDelayMs = (attempt: number) => Math.min(60, 2 ** attempt) * 60_000;

/** Marks an invitation email delivered, or backs off its next attempt after a failure. */
function invitationMailOutcome(attempt: number, sent: boolean) {
  return sent
    ? { deliveredAt: new Date() }
    : { nextDeliveryAt: new Date(Date.now() + mailRetryDelayMs(attempt)) };
}

export async function finishConnectionMail(
  db: DatabaseExecutor,
  id: string,
  attempt: number,
  sent: boolean,
) {
  const [invite] = await db
    .update(connectionInvitations)
    .set(invitationMailOutcome(attempt, sent))
    .where(
      and(
        eq(connectionInvitations.id, id),
        eq(connectionInvitations.status, "pending"),
        eq(connectionInvitations.deliveryAttempts, attempt),
      ),
    )
    .returning();
  if (invite) await connectionInvitationHints(db, invite);
  return null;
}
