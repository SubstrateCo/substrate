import { generateAvatarCode } from "@substrate/agent-avatars/config";
import {
  agentTriggerKinds,
  type SaveAgentTriggersInput,
  type AgentCatalog,
  type AgentConfiguration,
  type SaveAgentValues,
  type AgentAvatarCode,
  type AgentKind,
  type ListAgentsInput,
} from "@substrate/contracts/agents";
import type { HarnessKind } from "@substrate/contracts/harness-runtime";
import { newId } from "@substrate/contracts/ids";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { createActor } from "../../core/actors/provisioning/provisioning";
import { harnessAgent, userAgents } from "../../core/actors/user-agents.schema";
import { deviceOnline, findDevice } from "../../core/devices/repository";
import { desktopDevices } from "../../core/devices/schema";
import { effectsFor } from "../../core/effects";
import type { DatabaseExecutor } from "../../core/executor";
import { member, organization } from "../../core/organizations/schema";
import { AccessDeniedError, ValidationError } from "../../errors";
import { endMovedLeases } from "../agent-work/host/leases/lease";
import { endAgentTurns, endDeletedAgentWork } from "../agent-work/turns/stop";
import { deleteAgentDirectMessages } from "../messaging/conversations/direct-messages/agent-dms";
import { agentRefreshHints } from "../realtime/routing";
import { userAgentTriggers } from "./triggers.schema";
import { and, eq, getTableColumns, inArray, isNull, sql } from "drizzle-orm";

function configuration(row: typeof userAgents.$inferSelect): AgentConfiguration {
  const result: AgentConfiguration = {
    id: row.id,
    organizationId: row.organizationId,
    avatar: row.avatarCode,
    name: row.name,
    instructions: row.instructions,
    // SAFETY: this repository reads and writes harness agents only (`ownAgent`, `list`), and a
    // harness agent has a harness (user_agents_kind_check).
    harness: row.harness as HarnessKind,
    enabled: row.enabled,
    disabledApps: row.disabledApps,
    substrateGuide: row.substrateGuide,
    maxConcurrentTurns: row.maxConcurrentTurns,
  };
  if (row.model !== null) result.model = row.model;
  if (row.memoryModel !== null) result.memoryModel = row.memoryModel;
  return result;
}

/** Whose agent a write may change: the owner's, of one kind, and with `organizationId` there only. */
export interface AgentOwner {
  userId: string;
  kind: AgentKind;
  organizationId?: string;
}

const ownedBy = (owner: AgentOwner, id: string) =>
  and(
    eq(userAgents.id, id),
    eq(userAgents.userId, owner.userId),
    eq(userAgents.kind, owner.kind),
    owner.organizationId ? eq(userAgents.organizationId, owner.organizationId) : undefined,
    isNull(userAgents.deletedAt),
  );

/**
 * The one write of an owner's agent, of either kind: each kind's settings write only their own
 * fields through it. `shown` says whether members see the change: the agent's name, look or whether
 * it is on, read from the update's RETURNING old.*.
 */
export async function writeOwnAgent(
  db: DatabaseExecutor,
  owner: AgentOwner,
  id: string,
  values: Partial<typeof userAgents.$inferInsert>,
) {
  const [updated] = await db
    .update(userAgents)
    .set(values)
    .where(ownedBy(owner, id))
    .returning({
      ...getTableColumns(userAgents),
      previousName: sql<string>`old.name`,
      previousEnabled: sql<boolean>`old.enabled`,
      previousAvatar: sql<string>`old.avatar_code`,
    });
  if (!updated) throw new AccessDeniedError();
  const { previousName, previousEnabled, previousAvatar, ...row } = updated;
  const shown =
    previousName !== row.name ||
    previousEnabled !== row.enabled ||
    previousAvatar !== row.avatarCode;
  return { row, shown };
}

/**
 * Creates an owner's agent of either kind, with its actor, in the caller's transaction: every
 * agent has its actor. Fails unless the owner is a member of the workspace.
 */
export async function insertOwnAgent(
  tx: DatabaseExecutor,
  owner: { userId: string; organizationId: string },
  values: Omit<typeof userAgents.$inferInsert, "id" | "userId" | "organizationId" | "avatarCode">,
) {
  const [membership] = await tx
    .select({ id: member.id })
    .from(member)
    .where(and(eq(member.organizationId, owner.organizationId), eq(member.userId, owner.userId)));
  if (!membership) throw new AccessDeniedError();
  const id = newId();
  const [row] = await tx
    .insert(userAgents)
    .values({
      ...values,
      id,
      userId: owner.userId,
      organizationId: owner.organizationId,
      avatarCode: generateAvatarCode(id),
    })
    .returning();
  await createActor(tx, { organizationId: owner.organizationId, type: "agent", userAgentId: id });
  return row!;
}

/**
 * Removes an owner's agent of either kind: it is marked deleted and off, its work ends, and its
 * direct conversations are deleted. Its actor stays, so the messages it wrote keep their author.
 * In the caller's transaction.
 */
export async function removeOwnAgent(tx: DatabaseExecutor, owner: AgentOwner, id: string) {
  const { row } = await writeOwnAgent(tx, owner, id, { deletedAt: new Date(), enabled: false });
  await endDeletedAgentWork(tx, row.id);
  await deleteAgentDirectMessages(tx, owner.userId, row.id);
  return row;
}

/**
 * Tells the owner's clients that one of their agents changed, and the members who show the agent
 * when `shown`; run settings and connections are the owner's alone.
 */
export async function agentChanged(db: DatabaseExecutor, userId: string, shown: boolean) {
  if (!shown) return effectsFor(db).hint({ audience: realtimeKeys.user(userId), domain: "agents" });
  for (const hint of await agentRefreshHints(db, userId)) effectsFor(db).hint(hint);
}

/**
 * `installationId` names the calling desktop, when the request came from one.
 * `organizationId` is the session's active organization: lists default to it, and new agents
 * belong to it.
 */
export function createAgentRepository(
  db: DatabaseExecutor,
  userId: string,
  installationId?: string,
  organizationId?: string | null,
) {
  function activeOrganization() {
    if (!organizationId) throw new ValidationError("Choose a workspace first.");
    return organizationId;
  }
  /**
   * `shown` is false when the change is seen only by the owner (home device, triggers): other
   * members show the agent's name and picture, not its run settings.
   */
  const changed = (tx = db, shown = true) => agentChanged(tx, userId, shown);
  const harnessOwner: AgentOwner = { userId, kind: "harness" };
  async function currentDevice() {
    return installationId ? findDevice(db, userId, installationId) : null;
  }
  // External agents have their own settings, with their connection (external-assistants).
  const ownAgent = (id: string) =>
    and(
      eq(userAgents.id, id),
      eq(userAgents.userId, userId),
      isNull(userAgents.deletedAt),
      harnessAgent,
    );
  async function updateOwnAgent(id: string, values: Partial<typeof userAgents.$inferInsert>) {
    await writeOwnAgent(db, harnessOwner, id, values);
    await changed(db, false);
    return null;
  }
  /** A harness agent on the calling desktop, created with its actor by `insertOwnAgent`. */
  async function createAgent(
    values: Omit<typeof userAgents.$inferInsert, "id" | "userId" | "organizationId" | "avatarCode">,
  ) {
    const workspace = { userId, organizationId: activeOrganization() };
    const homeDeviceId = (await currentDevice())?.id ?? null;
    return db.transaction((tx) => insertOwnAgent(tx, workspace, { ...values, homeDeviceId }));
  }
  return {
    async list(options: ListAgentsInput = {}): Promise<AgentCatalog> {
      const inWorkspace = options.allOrganizations
        ? undefined
        : eq(userAgents.organizationId, activeOrganization());
      // The workspace name rides on the same statement: one join on the organization's key.
      const rows = await db
        .select({
          agent: userAgents,
          organizationName: organization.name,
          device: { id: desktopDevices.id, name: desktopDevices.name, online: deviceOnline },
        })
        .from(userAgents)
        .innerJoin(organization, eq(organization.id, userAgents.organizationId))
        .leftJoin(
          desktopDevices,
          and(
            eq(desktopDevices.id, userAgents.homeDeviceId),
            eq(desktopDevices.userId, userAgents.userId),
          ),
        )
        .where(
          and(
            eq(userAgents.userId, userId),
            inWorkspace,
            isNull(userAgents.deletedAt),
            harnessAgent,
          ),
        );
      const ids = rows.map((row) => row.agent.id);
      const overrides = ids.length
        ? await db
            .select()
            .from(userAgentTriggers)
            .where(inArray(userAgentTriggers.userAgentId, ids))
        : [];
      const current = await currentDevice();
      const organizations = new Map(
        rows.map((row) => [row.agent.organizationId, row.organizationName]),
      );
      return {
        agents: rows.map((row) => configuration(row.agent)),
        organizations: [...organizations].map(([id, name]) => ({ id, name })),
        runSettings: rows.map(({ agent, device }) => ({
          agentId: agent.id,
          homeDevice: device?.id ? { ...device, current: device.id === current?.id } : null,
          triggers: agentTriggerKinds.map((kind) => {
            const row = overrides.find(
              (override) => override.userAgentId === agent.id && override.kind === kind,
            );
            return { kind, enabled: row?.enabled ?? true };
          }),
        })),
      };
    },
    async saveAgent(input: SaveAgentValues): Promise<AgentConfiguration> {
      const { id } = input;
      const values = {
        name: input.name,
        instructions: input.instructions,
        harness: input.harness,
        model: input.model ?? null,
        memoryModel: input.memoryModel ?? null,
        maxConcurrentTurns: input.maxConcurrentTurns,
        enabled: input.enabled,
        disabledApps: input.disabledApps,
        substrateGuide: input.substrateGuide,
      };
      // Members see the agent's name and whether it is on (its picture changes only through
      // setAvatar); the update's RETURNING old.* tells whether a save changed them.
      let shown = true;
      let row: typeof userAgents.$inferSelect;
      if (id) ({ row, shown } = await writeOwnAgent(db, harnessOwner, id, values));
      else row = await createAgent(values);
      if (!row.enabled) await endAgentTurns(db, row.id);
      // An enabled agent's routines may be due already.
      else effectsFor(db).routinesChanged();
      await changed(db, shown);
      return configuration(row);
    },
    /**
     * Moves the agent to the calling desktop. Its folder on the old device is not copied, and
     * its live turns there end now, so that their work resumes here.
     */
    async setHomeDevice(id: string): Promise<null> {
      const device = await currentDevice();
      if (!device) throw new ValidationError("Open Substrate on the desktop that should run it.");
      await updateOwnAgent(id, { homeDeviceId: device.id });
      await endMovedLeases(db, id, device.id);
      return null;
    },
    async saveTriggers(input: SaveAgentTriggersInput): Promise<null> {
      return db.transaction(async (tx) => {
        const [agent] = await tx
          .select({ id: userAgents.id })
          .from(userAgents)
          .where(ownAgent(input.agentId));
        if (!agent) throw new AccessDeniedError();
        const triggers = [...new Map(input.triggers.map((trigger) => [trigger.kind, trigger]))];
        if (triggers.length)
          await tx
            .insert(userAgentTriggers)
            .values(triggers.map(([, trigger]) => ({ userAgentId: agent.id, ...trigger })))
            .onConflictDoUpdate({
              target: [userAgentTriggers.userAgentId, userAgentTriggers.kind],
              set: { enabled: sql`excluded.enabled`, updatedAt: new Date() },
            });
        if (triggers.length) await changed(tx, false);
        return null;
      });
    },
    async setAvatar(id: string, avatar: AgentAvatarCode): Promise<AgentConfiguration> {
      const { row } = await writeOwnAgent(db, harnessOwner, id, { avatarCode: avatar });
      await changed();
      return configuration(row);
    },
    async deleteAgent(id: string): Promise<null> {
      return db.transaction(async (tx) => {
        await removeOwnAgent(tx, harnessOwner, id);
        await changed(tx);
        return null;
      });
    },
  };
}
