import { generateAvatarCode } from "@substrate/agent-avatars/config";
import { agentAvatarCode } from "@substrate/contracts/agents";
import {
  externalAssistantLimits,
  externalKeyPrefix,
  isExternalKey,
  type CreateExternalAssistantValues,
  type ExternalAssistantConfiguration,
  type ExternalProvider,
  type IssuedExternalKey,
  type SignalUrlStatus,
  type UpdateExternalAssistantValues,
} from "@substrate/contracts/external-assistants";
import { newId } from "@substrate/contracts/ids";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { activeActorCondition } from "../../../core/actors/access";
import { externalAssistants } from "../../../core/actors/external-assistants.schema";
import { createActor } from "../../../core/actors/provisioning/provisioning";
import { actors } from "../../../core/actors/schema";
import { effectsFor, type Committed } from "../../../core/effects";
import { entities } from "../../../core/entities/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import { member } from "../../../core/organizations/schema";
import { AccessDeniedError, ValidationError, violatedConstraint } from "../../../errors";
import { deleteExternalAssistantDirectMessages } from "../../messaging/conversations/direct-messages/agent-dms";
import { endSignalUrl, signalUrlStatusOf } from "../receiving/receiving";
import { externalAssistantCredentials } from "./credentials.schema";
import { and, count, eq, isNull, lt, sql } from "drizzle-orm";
import { createHash } from "node:crypto";

type AssistantRow = typeof externalAssistants.$inferSelect;
type LiveCredential = { keyPrefix: string; createdAt: Date; lastUsedAt: Date | null } | null;

/** SHA-256 of the whole key, as hex. Only this is stored. */
export function hashExternalKey(key: string) {
  return createHash("sha256").update(key).digest("hex");
}

/** A new key: the prefix, then 32 random bytes as unpadded base64url. */
function generateExternalKey(): IssuedExternalKey {
  const random = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  return { key: `${externalKeyPrefix}${random}`, keyPrefix: random.slice(0, 8) };
}

function configuration(
  row: AssistantRow,
  credential: LiveCredential,
  signalUrlStatus: SignalUrlStatus,
): ExternalAssistantConfiguration {
  return {
    id: row.id,
    organizationId: row.organizationId,
    provider: row.provider,
    name: row.name,
    label: row.label,
    instructions: row.instructions,
    enabled: row.enabled,
    disabledApps: row.disabledApps,
    avatar: row.avatarCode,
    verifiedAt: row.verifiedAt?.toISOString() ?? null,
    connection: {
      keyPrefix: credential?.keyPrefix ?? null,
      keyCreatedAt: credential?.createdAt.toISOString() ?? null,
      lastSeenAt: credential?.lastUsedAt?.toISOString() ?? null,
      signalUrl: signalUrlStatus,
    },
  };
}

const liveCredential = {
  keyPrefix: externalAssistantCredentials.keyPrefix,
  createdAt: externalAssistantCredentials.createdAt,
  lastUsedAt: externalAssistantCredentials.lastUsedAt,
};

/** The owner's external assistants in one organization. */
export function createExternalAssistantRepository(
  db: DatabaseExecutor,
  userId: string,
  organizationId: string,
) {
  const own = (id: string) =>
    and(
      eq(externalAssistants.id, id),
      eq(externalAssistants.userId, userId),
      eq(externalAssistants.organizationId, organizationId),
      isNull(externalAssistants.deletedAt),
    );
  /**
   * `shown` is true when members see the change: the assistant's name, look or whether it is on.
   */
  function changed(tx: DatabaseExecutor, shown: boolean) {
    effectsFor(tx).hint({ audience: realtimeKeys.user(userId), domain: "agents" });
    if (shown)
      effectsFor(tx).hint({
        audience: realtimeKeys.organization(organizationId),
        domain: "profile",
      });
  }
  function select(tx: DatabaseExecutor, where: ReturnType<typeof own>) {
    return tx
      .select({
        assistant: externalAssistants,
        credential: liveCredential,
        // In the same statement as the list: one index probe per assistant.
        signalUrl: signalUrlStatusOf(externalAssistants.id),
      })
      .from(externalAssistants)
      .leftJoin(
        externalAssistantCredentials,
        and(
          eq(externalAssistantCredentials.assistantId, externalAssistants.id),
          isNull(externalAssistantCredentials.revokedAt),
        ),
      )
      .where(where);
  }
  async function read(tx: DatabaseExecutor, id: string) {
    const [row] = await select(tx, own(id));
    if (!row) throw new AccessDeniedError();
    return configuration(row.assistant, row.credential, row.signalUrl);
  }
  return {
    async list(): Promise<ExternalAssistantConfiguration[]> {
      const rows = await select(
        db,
        and(
          eq(externalAssistants.userId, userId),
          eq(externalAssistants.organizationId, organizationId),
          isNull(externalAssistants.deletedAt),
        ),
      ).orderBy(externalAssistants.createdAt, externalAssistants.id);
      return rows.map((row) => configuration(row.assistant, row.credential, row.signalUrl));
    },
    /** The assistant and its actor are created together, so every assistant has its actor. */
    async create(input: CreateExternalAssistantValues): Promise<ExternalAssistantConfiguration> {
      return db.transaction(async (tx) => {
        const [membership] = await tx
          .select({ id: member.id })
          .from(member)
          .where(and(eq(member.organizationId, organizationId), eq(member.userId, userId)));
        if (!membership) throw new AccessDeniedError();
        const [existing] = await tx
          .select({ count: count() })
          .from(externalAssistants)
          .where(
            and(
              eq(externalAssistants.userId, userId),
              eq(externalAssistants.organizationId, organizationId),
              isNull(externalAssistants.deletedAt),
            ),
          );
        if (existing!.count >= externalAssistantLimits.perUser)
          throw new ValidationError(
            `You can connect up to ${externalAssistantLimits.perUser} assistants in a workspace. Remove one first.`,
          );
        const id = newId();
        const [row] = await tx
          .insert(externalAssistants)
          .values({
            id,
            userId,
            organizationId,
            provider: input.provider,
            name: input.name,
            label: input.label ?? null,
            instructions: input.instructions ?? "",
            avatarCode: generateAvatarCode(id),
          })
          .returning();
        await createActor(tx, { organizationId, type: "agent", externalAssistantId: id });
        changed(tx, true);
        return configuration(row!, null, "missing");
      });
    },
    /** Changes only the supplied fields. */
    async update(input: UpdateExternalAssistantValues): Promise<ExternalAssistantConfiguration> {
      const values: Partial<typeof externalAssistants.$inferInsert> = {};
      if (input.name !== undefined) values.name = input.name;
      if (input.label !== undefined) values.label = input.label;
      if (input.instructions !== undefined) values.instructions = input.instructions;
      if (input.enabled !== undefined) values.enabled = input.enabled;
      if (input.disabledApps !== undefined) values.disabledApps = input.disabledApps;
      if (input.avatar !== undefined) {
        if (!agentAvatarCode.safeParse(input.avatar).success)
          throw new ValidationError("Choose a look from the avatar picker.");
        values.avatarCode = input.avatar;
      }
      if (!Object.keys(values).length) return read(db, input.id);
      const [row] = await db
        .update(externalAssistants)
        .set(values)
        .where(own(input.id))
        .returning({ id: externalAssistants.id });
      if (!row) throw new AccessDeniedError();
      changed(
        db,
        values.name !== undefined ||
          values.enabled !== undefined ||
          values.avatarCode !== undefined,
      );
      return read(db, row.id);
    },
    /**
     * Removes the assistant and ends its key. Its actor stays, so the messages it wrote keep
     * their author.
     */
    async remove(id: string): Promise<null> {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .update(externalAssistants)
          .set({ deletedAt: new Date(), enabled: false })
          .where(own(id))
          .returning({ id: externalAssistants.id });
        if (!row) throw new AccessDeniedError();
        await tx
          .update(externalAssistantCredentials)
          .set({ revokedAt: new Date() })
          .where(
            and(
              eq(externalAssistantCredentials.assistantId, row.id),
              isNull(externalAssistantCredentials.revokedAt),
            ),
          );
        await endSignalUrl(tx, row.id, "assistant_removed");
        await deleteExternalAssistantDirectMessages(tx, userId, row.id);
        changed(tx, true);
        return null;
      });
    },
    /** Ends the live key, then issues a new one. The caller sees the whole key only here. */
    async issueKey(id: string): Promise<IssuedExternalKey> {
      const issued = generateExternalKey();
      try {
        return await db.transaction(async (tx) => {
          const [assistant] = await tx
            .select({ id: externalAssistants.id })
            .from(externalAssistants)
            .where(own(id));
          if (!assistant) throw new AccessDeniedError();
          await tx
            .update(externalAssistantCredentials)
            .set({ revokedAt: new Date() })
            .where(
              and(
                eq(externalAssistantCredentials.assistantId, assistant.id),
                isNull(externalAssistantCredentials.revokedAt),
              ),
            );
          // The hook was set up with the old key; the assistant sets it up again with the new one.
          await endSignalUrl(tx, assistant.id, "credential_replaced");
          await tx.insert(externalAssistantCredentials).values({
            assistantId: assistant.id,
            keyHash: hashExternalKey(issued.key),
            keyPrefix: issued.keyPrefix,
          });
          changed(tx, false);
          return issued;
        });
      } catch (error) {
        if (
          error instanceof Error &&
          violatedConstraint(error) === "external_assistant_credentials_live_unique"
        )
          throw new ValidationError("Another key was issued at the same time. Try again.");
        throw error;
      }
    },
  };
}

export interface ExternalAssistantIdentity {
  assistantId: string;
  userId: string;
  organizationId: string;
  actorEntityId: string;
  provider: ExternalProvider;
  name: string;
  disabledApps: (typeof externalAssistants.$inferSelect)["disabledApps"];
}

export interface AuthenticatedExternalAssistant extends ExternalAssistantIdentity {
  /** This call was the key's first use. Publish `externalAssistantFirstContactHint` once. */
  firstContact: boolean;
}

/**
 * Trusted, for the server's authentication layer: the assistant a key names, while the key is
 * live, the assistant is on and its actor is active. Records the key's use at most once a minute.
 * It does not check the owner's verified email: `workspaceContext` does that for each request.
 */
export async function authenticateExternalKey(
  db: DatabaseExecutor,
  key: string,
): Promise<AuthenticatedExternalAssistant | null> {
  if (!isExternalKey(key)) return null;
  const [row] = await db
    .select({
      credentialId: externalAssistantCredentials.id,
      lastUsedAt: externalAssistantCredentials.lastUsedAt,
      assistantId: externalAssistants.id,
      userId: externalAssistants.userId,
      organizationId: externalAssistants.organizationId,
      actorEntityId: actors.entityId,
      provider: externalAssistants.provider,
      name: externalAssistants.name,
      disabledApps: externalAssistants.disabledApps,
    })
    .from(externalAssistantCredentials)
    .innerJoin(
      externalAssistants,
      and(
        eq(externalAssistants.id, externalAssistantCredentials.assistantId),
        eq(externalAssistants.enabled, true),
        isNull(externalAssistants.deletedAt),
      ),
    )
    .innerJoin(
      actors,
      and(
        eq(actors.organizationId, externalAssistants.organizationId),
        eq(actors.externalAssistantId, externalAssistants.id),
      ),
    )
    .innerJoin(
      entities,
      and(
        eq(entities.organizationId, actors.organizationId),
        eq(entities.entityId, actors.entityId),
        isNull(entities.deletedAt),
      ),
    )
    .where(
      and(
        eq(externalAssistantCredentials.keyHash, hashExternalKey(key)),
        isNull(externalAssistantCredentials.revokedAt),
        activeActorCondition(),
      ),
    );
  if (!row) return null;
  const { credentialId, lastUsedAt, ...identity } = row;
  if (lastUsedAt && Date.now() - lastUsedAt.getTime() < 60_000)
    return { ...identity, firstContact: false };
  // A key read unused is updated only while it is still unused, so a returned row proves that
  // this call changed it from NULL. Of concurrent first calls, only one gets the row.
  const updated = await db
    .update(externalAssistantCredentials)
    .set({ lastUsedAt: sql`now()` })
    .where(
      and(
        eq(externalAssistantCredentials.id, credentialId),
        lastUsedAt
          ? lt(externalAssistantCredentials.lastUsedAt, sql`now() - interval '1 minute'`)
          : isNull(externalAssistantCredentials.lastUsedAt),
      ),
    )
    .returning({ id: externalAssistantCredentials.id });
  return { ...identity, firstContact: !lastUsedAt && updated.length > 0 };
}

/**
 * The hint the server publishes when `authenticateExternalKey` reports a key's first contact: the
 * owner's assistant settings show that it is connected.
 */
export function externalAssistantFirstContactHint(userId: string): Committed<null> {
  return { result: null, hints: [{ audience: realtimeKeys.user(userId), domain: "agents" }] };
}
