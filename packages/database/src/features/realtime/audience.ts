import type { RealtimeAudience } from "@substrate/contracts/realtime";

import { activeActorCondition } from "../../core/actors/access";
import { actors } from "../../core/actors/schema";
import { user } from "../../core/authentication/schema";
import { billingFactColumns, billingFacts, billingOpen } from "../../core/billing/access";
import { organizationBilling } from "../../core/billing/schema";
import { entities } from "../../core/entities/schema";
import type { DatabaseExecutor } from "../../core/executor";
import { organization } from "../../core/organizations/schema";
import { entityReaders } from "../../core/permissions/visibility";
import { conversationReaders } from "../messaging/access";
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";

declare const resolved: unique symbol;

/** Only resolveReceiver creates one, so audience filters see a checked identity. */
export interface RealtimeReceiver {
  userId: string;
  organizationId: string | null;
  actorId: string | null;
  readonly [resolved]: true;
}

export type ReceiverIdentity = Pick<RealtimeReceiver, "userId" | "organizationId">;

// SAFETY: the brand is type-only; resolveReceiver calls this after its checks pass.
const receiver = (value: Omit<RealtimeReceiver, typeof resolved>) => value as RealtimeReceiver;

export async function resolveReceiver(
  db: DatabaseExecutor,
  identity: ReceiverIdentity,
): Promise<RealtimeReceiver | null> {
  const [resolved] = await resolveReceivers(db, [identity]);
  return resolved ?? null;
}

export async function resolveReceivers(
  db: DatabaseExecutor,
  identities: readonly ReceiverIdentity[],
): Promise<(RealtimeReceiver | null)[]> {
  const accounts = [
    ...new Set(
      identities.flatMap((identity) => (identity.organizationId ? [] : [identity.userId])),
    ),
  ];
  const workspaces = [
    ...new Map(
      identities.flatMap(({ userId, organizationId }) =>
        organizationId
          ? [[JSON.stringify([organizationId, userId]), { userId, organizationId }]]
          : [],
      ),
    ).values(),
  ];
  const verified = new Set(
    accounts.length
      ? (
          await db
            .select({ id: user.id })
            .from(user)
            .where(and(inArray(user.id, accounts), eq(user.emailVerified, true)))
        ).map((viewer) => viewer.id)
      : [],
  );
  const now = new Date();
  const actorIds = new Map(
    workspaces.length
      ? (
          await db
            .select({
              id: actors.entityId,
              organizationId: actors.organizationId,
              userId: actors.userId,
              billing: billingFactColumns,
              createdAt: organization.createdAt,
            })
            .from(actors)
            .innerJoin(organization, eq(organization.id, actors.organizationId))
            .innerJoin(
              entities,
              and(
                eq(entities.entityId, actors.entityId),
                eq(entities.organizationId, actors.organizationId),
              ),
            )
            .innerJoin(user, and(eq(user.id, actors.userId), eq(user.emailVerified, true)))
            .leftJoin(
              organizationBilling,
              eq(organizationBilling.organizationId, actors.organizationId),
            )
            .where(
              and(
                or(
                  ...workspaces.map((identity) =>
                    and(
                      eq(actors.organizationId, identity.organizationId),
                      eq(actors.userId, identity.userId),
                    ),
                  ),
                ),
                eq(actors.type, "human"),
                isNull(entities.deletedAt),
                activeActorCondition(),
              ),
            )
        )
          // A locked workspace receives no workspace hints; its account connection stays.
          .filter((actor) => billingOpen(billingFacts(actor.billing, actor.createdAt), now))
          .map((actor) => [JSON.stringify([actor.organizationId, actor.userId]), actor.id])
      : [],
  );
  return identities.map(({ userId, organizationId }) => {
    if (!organizationId)
      return verified.has(userId)
        ? receiver({ userId, organizationId: null, actorId: null })
        : null;
    const actorId = actorIds.get(JSON.stringify([organizationId, userId]));
    return actorId ? receiver({ userId, organizationId, actorId }) : null;
  });
}

export type AudienceFilter = (receiver: RealtimeReceiver) => boolean;

/**
 * The receivers of an audience. With `candidates`, the filter is exact for those receivers only
 * and reads only their rows; it answers false for anyone else.
 */
export async function audienceRecipients(
  db: DatabaseExecutor,
  audience: Readonly<RealtimeAudience>,
  candidates?: readonly RealtimeReceiver[],
): Promise<AudienceFilter> {
  const candidateActors = (organizationId?: string) =>
    candidates && [
      ...new Set(
        candidates.flatMap((candidate) =>
          candidate.actorId &&
          (organizationId === undefined || candidate.organizationId === organizationId)
            ? [candidate.actorId]
            : [],
        ),
      ),
    ];
  const workspace = (receiver: RealtimeReceiver) =>
    receiver.organizationId !== null && receiver.actorId !== null;
  switch (audience[0]) {
    case "user":
      return (receiver) => receiver.userId === audience[1];
    case "organization":
      return (receiver) => workspace(receiver) && receiver.organizationId === audience[1];
    case "actor":
      return (receiver) =>
        workspace(receiver) &&
        receiver.organizationId === audience[1] &&
        receiver.actorId === audience[2];
    case "conversation": {
      const { publicIn, readers } = await conversationReaders(db, audience[1], candidateActors());
      const members = new Set(
        readers.map((reader) => JSON.stringify([reader.userId, reader.organizationId])),
      );
      return (receiver) =>
        workspace(receiver) &&
        (publicIn.includes(receiver.organizationId!) ||
          members.has(JSON.stringify([receiver.userId, receiver.organizationId])));
    }
    case "entity": {
      const [, organizationId, entityId] = audience;
      const actorIds = candidateActors(organizationId);
      if (actorIds && !actorIds.length) return () => false;
      const rows = await db.execute<{ entity_id: string }>(
        actorIds
          ? sql`SELECT entity_id FROM (${entityReaders(organizationId, entityId)}) readers
              WHERE entity_id = ANY(${sql.param(actorIds)}::uuid[])`
          : entityReaders(organizationId, entityId),
      );
      const readers = new Set(rows.map((row) => row.entity_id));
      return (receiver) =>
        workspace(receiver) &&
        receiver.organizationId === organizationId &&
        readers.has(receiver.actorId!);
    }
  }
}
