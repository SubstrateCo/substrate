import { generateAvatarCode } from "@substrate/agent-avatars/config";
import {
  agentTriggerKinds,
  type SaveAgentTriggersInput,
  type AgentCatalog,
  type AgentConfiguration,
  type SaveAgentValues,
  type AgentAvatarCode,
  type ListAgentsInput,
} from "@substrate/contracts/agents";
import { newId } from "@substrate/contracts/ids";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { createActor } from "../../core/actors/provisioning/provisioning";
import { userAgents } from "../../core/actors/user-agents.schema";
import { deviceOnline, findDevice } from "../../core/devices/repository";
import { desktopDevices } from "../../core/devices/schema";
import { effectsFor } from "../../core/effects";
import type { DatabaseExecutor } from "../../core/executor";
import { member } from "../../core/organizations/schema";
import { AccessDeniedError, mapPostgresError, ValidationError } from "../../errors";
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
    harness: row.harness,
    enabled: row.enabled,
    disabledApps: row.disabledApps,
    substrateGuide: row.substrateGuide,
    maxConcurrentTurns: row.maxConcurrentTurns,
  };
  if (row.model !== null) result.model = row.model;
  if (row.memoryModel !== null) result.memoryModel = row.memoryModel;
  return result;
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
  async function memberOrganization() {
    const id = activeOrganization();
    const [membership] = await db
      .select({ id: member.id })
      .from(member)
      .where(and(eq(member.organizationId, id), eq(member.userId, userId)));
    if (!membership) throw new AccessDeniedError();
    return id;
  }
  /**
   * `shown` is false when the change is seen only by the owner (home device, triggers): other
   * members show the agent's name and picture, not its run settings.
   */
  async function changed(tx = db, shown = true) {
    if (!shown)
      return effectsFor(tx).hint({ audience: realtimeKeys.user(userId), domain: "agents" });
    for (const hint of await agentRefreshHints(tx, userId)) effectsFor(tx).hint(hint);
  }
  async function currentDevice() {
    return installationId ? findDevice(db, userId, installationId) : null;
  }
  const ownAgent = (id: string) =>
    and(eq(userAgents.id, id), eq(userAgents.userId, userId), isNull(userAgents.deletedAt));
  async function updateOwnAgent(id: string, values: Partial<typeof userAgents.$inferInsert>) {
    const [row] = await db
      .update(userAgents)
      .set(values)
      .where(ownAgent(id))
      .returning({ id: userAgents.id });
    if (!row) throw new AccessDeniedError();
    await changed(db, false);
    return null;
  }
  /** The agent and its actor are created together, so every agent has its actor. */
  async function createAgent(
    values: Omit<typeof userAgents.$inferInsert, "id" | "userId" | "organizationId" | "avatarCode">,
  ) {
    const organization = await memberOrganization();
    const homeDeviceId = (await currentDevice())?.id ?? null;
    const id = newId();
    return db.transaction(async (tx) => {
      const rows = await tx
        .insert(userAgents)
        .values({
          ...values,
          id,
          userId,
          organizationId: organization,
          avatarCode: generateAvatarCode(id),
          homeDeviceId,
        })
        .returning();
      await createActor(tx, { organizationId: organization, type: "agent", userAgentId: id });
      return rows;
    });
  }
  return {
    async list(options: ListAgentsInput = {}): Promise<AgentCatalog> {
      const organization = options.allOrganizations
        ? undefined
        : eq(userAgents.organizationId, activeOrganization());
      const rows = await db
        .select({
          agent: userAgents,
          device: { id: desktopDevices.id, name: desktopDevices.name, online: deviceOnline },
        })
        .from(userAgents)
        .leftJoin(
          desktopDevices,
          and(
            eq(desktopDevices.id, userAgents.homeDeviceId),
            eq(desktopDevices.userId, userAgents.userId),
          ),
        )
        .where(and(eq(userAgents.userId, userId), organization, isNull(userAgents.deletedAt)));
      const ids = rows.map((row) => row.agent.id);
      const overrides = ids.length
        ? await db
            .select()
            .from(userAgentTriggers)
            .where(inArray(userAgentTriggers.userAgentId, ids))
        : [];
      const current = await currentDevice();
      return {
        agents: rows.map((row) => configuration(row.agent)),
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
        name: input.name.trim(),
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
      let row: typeof userAgents.$inferSelect | undefined;
      let enabledChanged = false;
      try {
        if (id) {
          const [updated] = await db
            .update(userAgents)
            .set(values)
            .where(ownAgent(id))
            .returning({
              ...getTableColumns(userAgents),
              previousName: sql<string>`old.name`,
              previousEnabled: sql<boolean>`old.enabled`,
            });
          if (updated) {
            const { previousName, previousEnabled, ...current } = updated;
            shown = previousName !== current.name || previousEnabled !== current.enabled;
            enabledChanged = previousEnabled !== current.enabled;
            row = current;
          }
        } else [row] = await createAgent(values);
      } catch (error) {
        if (!(error instanceof Error)) throw error;
        mapPostgresError(error, {
          uniqueConstraint: {
            user_agents_workspace_name_unique: "Agent name already taken in this workspace.",
          },
        });
      }
      if (!row) throw new AccessDeniedError();
      const analytics = {
        id: !id ? row.id : crypto.randomUUID(),
        timestamp: new Date(),
        userId,
        organizationId: row.organizationId,
      };
      if (!id)
        effectsFor(db).track({
          ...analytics,
          event: "agent_created",
          properties: { agent_id: row.id, enabled: row.enabled },
        });
      else if (enabledChanged)
        effectsFor(db).track({
          ...analytics,
          event: row.enabled ? "agent_enabled" : "agent_disabled",
          properties: { agent_id: row.id },
        });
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
      const [row] = await db
        .update(userAgents)
        .set({ avatarCode: avatar })
        .where(ownAgent(id))
        .returning();
      if (!row) throw new AccessDeniedError();
      await changed();
      return configuration(row);
    },
    async deleteAgent(id: string): Promise<null> {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .update(userAgents)
          .set({ deletedAt: new Date(), enabled: false })
          .where(ownAgent(id))
          .returning({ id: userAgents.id, organizationId: userAgents.organizationId });
        if (!row) throw new AccessDeniedError();
        effectsFor(tx).track({
          event: "agent_deleted",
          id: row.id,
          timestamp: new Date(),
          userId,
          organizationId: row.organizationId,
          properties: { agent_id: row.id },
        });
        await endDeletedAgentWork(tx, id);
        await deleteAgentDirectMessages(tx, userId, id);
        await changed(tx);
        return null;
      });
    },
  };
}
