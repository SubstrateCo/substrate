import type { FlagChange, FlagWrite } from "@substrate/contracts/feature-flags";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { ConflictError, ValidationError, mapPostgresError, postgresErrorCode } from "../../errors";
import { actors } from "../actors/schema";
import { commit, effectsFor } from "../effects";
import type { DatabaseExecutor } from "../executor";
import { organization } from "../organizations/schema";
import { featureFlags, flagAudit, memberFlags, organizationFlags } from "./schema";
import { and, eq } from "drizzle-orm";

type Override = Extract<FlagChange, { action: "override" }>;

async function applyOverride(
  enabled: boolean | null,
  ops: {
    read: () => Promise<{ enabled: boolean }[]>;
    remove: () => Promise<void>;
    upsert: (update: { enabled: boolean; updatedAt: Date }) => Promise<void>;
  },
) {
  const [previous] = await ops.read();
  if (enabled === null) await ops.remove();
  else await ops.upsert({ enabled, updatedAt: new Date() });
  return previous;
}

async function writeOverride(
  db: DatabaseExecutor,
  flagKey: string,
  { organizationId, userId, enabled }: Override,
) {
  let previous: { enabled: boolean } | undefined;
  let audience:
    | ReturnType<typeof realtimeKeys.organization | typeof realtimeKeys.actor>
    | undefined;
  if (userId !== null) {
    const t = memberFlags;
    const where = and(
      eq(t.organizationId, organizationId),
      eq(t.userId, userId),
      eq(t.flagKey, flagKey),
    );
    previous = await applyOverride(enabled, {
      read: () => db.select({ enabled: t.enabled }).from(t).where(where),
      remove: async () => {
        await db.delete(t).where(where);
      },
      upsert: async (set) => {
        await db
          .insert(t)
          .values({ organizationId, userId, flagKey, enabled: set.enabled })
          .onConflictDoUpdate({ target: [t.organizationId, t.userId, t.flagKey], set });
      },
    });
    const [actor] = await db
      .select({ id: actors.entityId })
      .from(actors)
      .where(and(eq(actors.organizationId, organizationId), eq(actors.userId, userId)));
    if (actor) audience = realtimeKeys.actor(organizationId, actor.id);
  } else {
    const t = organizationFlags;
    const where = and(eq(t.organizationId, organizationId), eq(t.flagKey, flagKey));
    previous = await applyOverride(enabled, {
      read: () => db.select({ enabled: t.enabled }).from(t).where(where),
      remove: async () => {
        await db.delete(t).where(where);
      },
      upsert: async (set) => {
        await db
          .insert(t)
          .values({ organizationId, flagKey, enabled: set.enabled })
          .onConflictDoUpdate({ target: [t.organizationId, t.flagKey], set });
      },
    });
    audience = realtimeKeys.organization(organizationId);
  }
  if (!previous && enabled === null) throw new ConflictError("This override no longer exists.");
  if (audience) effectsFor(db).hint({ audience, domain: "organization", scope: "feature-flags" });
  return {
    organizationId,
    targetUserId: userId,
    before: previous ?? null,
    after: enabled === null ? null : { enabled },
  };
}

async function apply(db: DatabaseExecutor, key: string, change: FlagChange) {
  const where = eq(featureFlags.key, key);
  const [before] = await db.select().from(featureFlags).where(where);
  if (change.action !== "create" && !before) throw new ValidationError("Unknown feature flag.");
  if (before?.archivedAt && (change.action === "update" || change.action === "override"))
    throw new ConflictError("Restore this flag first.");
  if (change.action === "override") return writeOverride(db, key, change);
  let after;
  if (change.action === "create" || change.action === "update") {
    const { name, description, defaultEnabled } = change;
    const values = { name, description, defaultEnabled };
    if (change.action === "create") {
      [after] = await db
        .insert(featureFlags)
        .values({ key, ...values })
        .returning();
    } else {
      [after] = await db
        .update(featureFlags)
        .set({ ...values, updatedAt: new Date() })
        .where(where)
        .returning();
    }
  } else if (change.action === "delete") {
    if (!before?.archivedAt) throw new ConflictError("Archive this flag before deleting it.");
    await db.delete(featureFlags).where(where);
  } else {
    [after] = await db
      .update(featureFlags)
      .set({ archivedAt: change.action === "archive" ? new Date() : null, updatedAt: new Date() })
      .where(where)
      .returning();
  }
  if (
    before?.defaultEnabled !== after?.defaultEnabled ||
    Boolean(before?.archivedAt) !== Boolean(after?.archivedAt)
  ) {
    for (const { id } of await db.select({ id: organization.id }).from(organization)) {
      effectsFor(db).hint({
        audience: realtimeKeys.organization(id),
        domain: "organization",
        scope: "feature-flags",
      });
    }
  }
  return { before: before ?? null, after: after ?? null };
}

export async function changeFlag(
  db: DatabaseExecutor,
  key: string,
  input: FlagWrite,
  operator: { id: string; email: string },
) {
  try {
    return await db.transaction(
      (tx) =>
        commit(tx, async (write) => {
          const facts = await apply(write, key, input.change);
          await write.insert(flagAudit).values({
            ...facts,
            flagKey: key,
            operatorUserId: operator.id,
            operatorEmail: operator.email,
            action: input.change.action,
            reason: input.reason,
          });
          return { key };
        }),
      { isolationLevel: "serializable" },
    );
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    if (postgresErrorCode(error) === "40001")
      throw new ConflictError("Flags changed. Refresh and try again.");
    mapPostgresError(error, {
      unique: "This flag key is already in use.",
      foreignKey: "Unknown organization or member.",
    });
  }
}
