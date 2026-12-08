import {
  defaultPresencePreferences,
  type PresencePreferences,
  type UpdatePresencePreferences,
} from "@substrate/contracts/presence";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { activeActorCondition } from "../../core/actors/access";
import { actors } from "../../core/actors/schema";
import { user } from "../../core/authentication/schema";
import { commit, effectsFor, type Committed } from "../../core/effects";
import { entities } from "../../core/entities/schema";
import type { Database, DatabaseExecutor } from "../../core/executor";
import { AccessDeniedError, ConflictError, ValidationError } from "../../errors";
import { inCallCondition } from "../meetings/presence";
import { liveApprovedParticipant, visibleConversations } from "../messaging/access";
import { messagingConversations, messagingParticipants } from "../messaging/schema";
import { resolveReceiver } from "../realtime/audience";
import type { RealtimeReceiver } from "../realtime/audience";
import { presenceAccountPreferences, presencePreferences } from "./schema";
import { and, eq, exists, inArray, isNull, or, sql } from "drizzle-orm";

export type PresenceIdentity = Pick<RealtimeReceiver, "userId" | "organizationId"> & {
  organizationId: string;
};
export interface PresencePerson extends PresenceIdentity {
  actorId: string;
}
export interface StoredPresencePreferences {
  preferences: PresencePreferences;
  revision: number;
  checkedAt: number;
}

async function requirePerson(db: DatabaseExecutor, identity: PresenceIdentity) {
  const receiver = await resolveReceiver(db, identity);
  if (!receiver?.actorId) throw new AccessDeniedError();
  return { ...identity, actorId: receiver.actorId };
}

function storedPreferences(
  account: typeof presenceAccountPreferences.$inferSelect | null | undefined,
  workspace?: typeof presencePreferences.$inferSelect | null,
  checkedAt = Date.now(),
): StoredPresencePreferences {
  return {
    preferences: {
      mode: account?.mode ?? "automatic",
      expiresAt: account?.expiresAt?.toISOString() ?? null,
      sharing: workspace?.sharing ?? defaultPresencePreferences.sharing,
      partnerSharing: workspace?.partnerSharing ?? defaultPresencePreferences.partnerSharing,
    },
    revision: account?.revision ?? 0,
    checkedAt,
  };
}

export async function readPresenceAvailability(
  db: DatabaseExecutor,
  userId: string,
  organizationIds: string[] = [],
) {
  const checkedAt = Date.now();
  const rows = await db
    .select({
      account: presenceAccountPreferences,
      workspace: presencePreferences,
    })
    .from(user)
    .leftJoin(presenceAccountPreferences, eq(presenceAccountPreferences.userId, user.id))
    .leftJoin(
      presencePreferences,
      and(
        eq(presencePreferences.userId, user.id),
        inArray(presencePreferences.organizationId, organizationIds),
      ),
    )
    .where(and(eq(user.id, userId), eq(user.emailVerified, true)));
  const first = rows[0];
  if (!first) throw new AccessDeniedError();
  return {
    ...storedPreferences(first.account, undefined, checkedAt),
    workspaces: rows.flatMap(({ workspace }) =>
      workspace
        ? [
            {
              organizationId: workspace.organizationId,
              sharing: workspace.sharing,
              partnerSharing: workspace.partnerSharing,
            },
          ]
        : [],
    ),
  };
}

export async function readPresencePreferences(
  db: DatabaseExecutor,
  identity: PresenceIdentity,
): Promise<StoredPresencePreferences> {
  await requirePerson(db, identity);
  return storedPresencePreferences(db, identity);
}

/** The stored preferences of a person the caller has checked. */
async function storedPresencePreferences(
  db: DatabaseExecutor,
  identity: PresenceIdentity,
): Promise<StoredPresencePreferences> {
  const [row] = await db
    .select({
      account: presenceAccountPreferences,
      workspace: presencePreferences,
    })
    .from(user)
    .leftJoin(presenceAccountPreferences, eq(presenceAccountPreferences.userId, user.id))
    .leftJoin(
      presencePreferences,
      and(
        eq(presencePreferences.organizationId, identity.organizationId),
        eq(presencePreferences.userId, user.id),
      ),
    )
    .where(eq(user.id, identity.userId));
  const stored = storedPreferences(row?.account, row?.workspace);
  if (
    stored.preferences.mode === "away" &&
    stored.preferences.expiresAt &&
    Date.parse(stored.preferences.expiresAt) <= Date.now()
  ) {
    stored.preferences.mode = "automatic";
    stored.preferences.expiresAt = null;
  }
  return stored;
}

export async function writePresencePreferences(
  db: Database,
  identity: PresenceIdentity,
  input: UpdatePresencePreferences,
): Promise<
  Committed<StoredPresencePreferences & { person: PresencePerson; globalChanged: boolean }>
> {
  return commit(db, async (tx) => {
    const person = await requirePerson(tx, identity);
    // Defaults stand in for rows that do not exist yet; the rows are created only to change them.
    const current = await storedPresencePreferences(tx, identity);
    const preferences: PresencePreferences = { ...current.preferences };
    if (input.mode !== undefined) preferences.mode = input.mode;
    if (input.sharing !== undefined) preferences.sharing = input.sharing;
    if (input.partnerSharing !== undefined) preferences.partnerSharing = input.partnerSharing;
    if (input.expiresAt !== undefined) preferences.expiresAt = input.expiresAt;
    if (preferences.mode !== "away") {
      if (input.expiresAt != null) throw new ValidationError("Only away mode can expire.");
      preferences.expiresAt = null;
    }
    if (input.expiresAt && new Date(input.expiresAt).getTime() <= Date.now())
      throw new ValidationError("Away expiration must be in the future.");
    const expiry = (value: string | null) => (value === null ? null : Date.parse(value));
    // A save that repeats the stored values writes nothing and tells no one.
    const globalChanged =
      preferences.mode !== current.preferences.mode ||
      expiry(preferences.expiresAt) !== expiry(current.preferences.expiresAt);
    const visibilityChanged =
      preferences.sharing !== current.preferences.sharing ||
      preferences.partnerSharing !== current.preferences.partnerSharing;
    if (!globalChanged && !visibilityChanged)
      return {
        preferences,
        revision: current.revision,
        person,
        globalChanged,
        checkedAt: Date.now(),
      };
    const [created] = await tx
      .insert(presenceAccountPreferences)
      .values({ userId: identity.userId })
      .onConflictDoNothing()
      .returning({ revision: presenceAccountPreferences.revision });
    await tx.insert(presencePreferences).values(identity).onConflictDoNothing();
    // A row created just now starts at its own revision, not the read's default.
    let revision = created?.revision ?? current.revision;
    if (globalChanged) {
      const [row] = await tx
        .update(presenceAccountPreferences)
        .set({
          mode: preferences.mode,
          expiresAt: preferences.expiresAt ? new Date(preferences.expiresAt) : null,
          revision: sql`${presenceAccountPreferences.revision} + 1`,
        })
        .where(
          and(
            eq(presenceAccountPreferences.userId, identity.userId),
            eq(presenceAccountPreferences.revision, revision),
          ),
        )
        .returning({ revision: presenceAccountPreferences.revision });
      if (!row) throw new ConflictError("Presence preferences changed. Try again.");
      revision = row.revision;
    }
    if (visibilityChanged) {
      // Write only supplied visibility fields, so concurrent partial edits do not clobber each other.
      const visibility: Partial<Pick<PresencePreferences, "sharing" | "partnerSharing">> = {};
      if (input.sharing !== undefined) visibility.sharing = input.sharing;
      if (input.partnerSharing !== undefined) visibility.partnerSharing = input.partnerSharing;
      await tx
        .update(presencePreferences)
        .set(visibility)
        .where(
          and(
            eq(presencePreferences.organizationId, identity.organizationId),
            eq(presencePreferences.userId, identity.userId),
          ),
        );
    }
    effectsFor(tx).hint({
      audience: realtimeKeys.user(identity.userId),
      domain: "presence-preferences",
    });
    return { preferences, revision, person, globalChanged, checkedAt: Date.now() };
  });
}

/**
 * Only named people are queried; approved shared conversations do not expose a directory. Each
 * person says whether they are in a call; the caller decides whether the viewer may see that.
 */
export async function authorizedPresencePeople(
  db: DatabaseExecutor,
  identity: PresenceIdentity,
  actorIds: string[],
): Promise<(PresencePerson & StoredPresencePreferences & { inCall: boolean })[]> {
  await requirePerson(db, identity);
  if (!actorIds.length) return [];
  if (actorIds.length > 100) throw new ValidationError("Too many presence watches.");
  const checkedAt = Date.now();
  const rows = await db
    .select({
      actorId: actors.entityId,
      organizationId: actors.organizationId,
      userId: sql<string>`${actors.userId}`,
      inCall: sql<boolean>`${inCallCondition(db, sql`${actors.userId}`)}`,
      workspace: presencePreferences,
      account: presenceAccountPreferences,
    })
    .from(actors)
    .innerJoin(
      entities,
      and(
        eq(entities.organizationId, actors.organizationId),
        eq(entities.entityId, actors.entityId),
      ),
    )
    .innerJoin(user, and(eq(user.id, actors.userId), eq(user.emailVerified, true)))
    .leftJoin(
      presencePreferences,
      and(
        eq(presencePreferences.organizationId, actors.organizationId),
        eq(presencePreferences.userId, actors.userId),
      ),
    )
    .leftJoin(presenceAccountPreferences, eq(presenceAccountPreferences.userId, actors.userId))
    .where(
      and(
        inArray(actors.entityId, actorIds),
        eq(actors.type, "human"),
        activeActorCondition(),
        isNull(entities.deletedAt),
        or(
          eq(actors.organizationId, identity.organizationId),
          exists(
            db
              .select({ id: messagingConversations.id })
              .from(messagingConversations)
              .innerJoin(
                messagingParticipants,
                and(
                  eq(messagingParticipants.conversationId, messagingConversations.id),
                  eq(messagingParticipants.actorEntityId, actors.entityId),
                  eq(messagingParticipants.organizationId, actors.organizationId),
                  liveApprovedParticipant(db),
                ),
              )
              .where(
                and(
                  eq(messagingConversations.kind, "channel"),
                  visibleConversations(db, identity),
                  visibleConversations(db, {
                    userId: actors.userId,
                    organizationId: actors.organizationId,
                  }),
                ),
              ),
          ),
        ),
      ),
    );
  return rows.map(({ account, workspace, ...person }) => ({
    ...person,
    ...storedPreferences(account, workspace, checkedAt),
  }));
}
