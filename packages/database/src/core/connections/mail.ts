import type { DatabaseExecutor } from "../executor";
import { organization } from "../organizations/schema";
import { connectionInvitationHints } from "./invitations";
import { connectionInvitations } from "./schema";
import { and, eq, gt, isNull, sql } from "drizzle-orm";

const maxAttempts = 5;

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
      SELECT ${connectionInvitations.id} AS id
      FROM ${connectionInvitations}
      WHERE ${connectionInvitations.status} = 'pending'
        AND ${connectionInvitations.recipientUserId} IS NULL
        AND ${connectionInvitations.deliveredAt} IS NULL
        AND ${connectionInvitations.deliveryAttempts} < ${maxAttempts}
        AND ${connectionInvitations.nextDeliveryAt} <= now()
        AND ${connectionInvitations.expiresAt} > now()
      ORDER BY ${connectionInvitations.createdAt}
      FOR UPDATE OF ${connectionInvitations} SKIP LOCKED LIMIT 1
    )
    UPDATE ${connectionInvitations}
    SET delivery_attempts = ${connectionInvitations.deliveryAttempts} + 1,
      next_delivery_at = now() + interval '5 minutes'
    FROM candidate, ${organization}
    WHERE ${connectionInvitations.id} = candidate.id
      AND ${organization.id} = ${connectionInvitations.organizationId}
    RETURNING ${connectionInvitations.id} AS id, ${connectionInvitations.email} AS email,
      ${connectionInvitations.deliveryAttempts} AS attempt, NULL AS name,
      ${organization.name} AS "organizationName", true AS connection
  `);
  return row ?? null;
}

/** How long a failed invitation email waits before its next attempt. */
export const mailRetryDelayMs = (attempt: number) => Math.min(60, 2 ** attempt) * 60_000;

/** Return the delay only when this settlement scheduled a retry. */
export async function finishConnectionMail(
  db: DatabaseExecutor,
  id: string,
  attempt: number,
  sent: boolean,
) {
  const current = and(
    eq(connectionInvitations.id, id),
    eq(connectionInvitations.status, "pending"),
    eq(connectionInvitations.deliveryAttempts, attempt),
    isNull(connectionInvitations.recipientUserId),
    isNull(connectionInvitations.deliveredAt),
    gt(connectionInvitations.expiresAt, sql`now()`),
  );
  const retryMs = !sent && attempt < maxAttempts ? mailRetryDelayMs(attempt) : null;
  // The last claim already persisted exhaustion. Notify viewers without rewriting it.
  const [invite] =
    !sent && retryMs === null
      ? await db.select().from(connectionInvitations).where(current)
      : await db
          .update(connectionInvitations)
          .set(
            retryMs === null
              ? { deliveredAt: sql`now()` }
              : { nextDeliveryAt: sql`now() + ${retryMs} * interval '1 millisecond'` },
          )
          .where(current)
          .returning();
  if (!invite) return null;
  await connectionInvitationHints(db, invite);
  return retryMs;
}
