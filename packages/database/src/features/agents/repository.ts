import { generateAvatarCode } from "@substrate/agent-avatars/config";
import {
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
import { discardInferredReplies, discardObservations } from "../agent-work/admission/activity";
import { endMovedLeasesEffect } from "../agent-work/host/leases/lease";
import { refreshLimitWarnings } from "../agent-work/owner/execution-limits";
import { endAgentTurns, endDeletedAgentWork } from "../agent-work/turns/stop";
import { failWork, runWorkflow, step } from "../agent-work/workflow";
import { endAgentParticipations } from "../messaging/conversations/agent-memberships";
import { deleteAgentDirectMessages } from "../messaging/conversations/direct-messages/agent-dms";
import { agentRefreshHints } from "../realtime/routing";
import { and, desc, eq, exists, getTableColumns, isNull, sql } from "drizzle-orm";
import { Effect } from "effect";

export function agentSaveError(error: Error): never {
  mapPostgresError(error, {
    uniqueConstraint: {
      user_agents_workspace_name_unique: "Agent name already taken in this workspace.",
      user_agents_default_unique: "Your default agent changed. Try again.",
    },
  });
}

function configuration(row: typeof userAgents.$inferSelect): AgentConfiguration {
  const result: AgentConfiguration = {
    id: row.id,
    organizationId: row.organizationId,
    avatar: row.avatarCode,
    name: row.name,
    instructions: row.instructions,
    harness: row.harness,
    enabled: row.enabled,
    isDefault: row.isDefault,
    disabledApps: row.disabledApps,
    substrateGuide: row.substrateGuide,
    maxConcurrentTurns: row.maxConcurrentTurns,
    executionLimits: row.executionLimits,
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
  async function targetDevice(deviceId?: string) {
    if (!deviceId) return currentDevice();
    const [device] = await db
      .select({ id: desktopDevices.id })
      .from(desktopDevices)
      .where(and(eq(desktopDevices.userId, userId), eq(desktopDevices.id, deviceId)));
    if (!device) throw new AccessDeniedError();
    return device;
  }
  const ownAgent = (id: string) =>
    and(eq(userAgents.id, id), eq(userAgents.userId, userId), isNull(userAgents.deletedAt));
  async function clearDefault(tx: DatabaseExecutor) {
    await tx
      .update(userAgents)
      .set({ isDefault: false })
      .where(and(eq(userAgents.userId, userId), eq(userAgents.isDefault, true)));
  }
  const updateOwnAgent = Effect.fn("updateOwnAgent")(function* (
    id: string,
    values: Partial<typeof userAgents.$inferInsert>,
  ) {
    const [row] = yield* step(() =>
      db.update(userAgents).set(values).where(ownAgent(id)).returning({ id: userAgents.id }),
    );
    if (!row) return yield* failWork(new AccessDeniedError());
    yield* step(() => changed(db, false));
    return null;
  });
  const setHomeDevice = Effect.fn("setHomeDevice")(function* (id: string, deviceId?: string) {
    const device = yield* step(() => targetDevice(deviceId));
    if (!device)
      return yield* failWork(
        new ValidationError("Open Substrate on the desktop that should run it."),
      );
    yield* updateOwnAgent(id, { homeDeviceId: device.id });
    yield* endMovedLeasesEffect(db, id, device.id);
    return null;
  });
  const saveTriggers = Effect.fn("saveTriggers")(function* (input: SaveAgentTriggersInput) {
    if ("proactiveEnabled" in input) {
      yield* updateOwnAgent(input.agentId, { proactiveEnabled: input.proactiveEnabled });
      if (!input.proactiveEnabled) yield* step(() => discardInferredReplies(db, input.agentId));
      return null;
    }
    const [device] = yield* step(() =>
      db
        .update(desktopDevices)
        .set({ backgroundPaused: input.backgroundPaused })
        .where(
          and(
            eq(desktopDevices.id, input.deviceId),
            eq(desktopDevices.userId, userId),
            exists(
              db
                .select({ id: userAgents.id })
                .from(userAgents)
                .where(and(ownAgent(input.agentId), eq(userAgents.homeDeviceId, input.deviceId))),
            ),
          ),
        )
        .returning({ id: desktopDevices.id }),
    );
    if (!device) return yield* failWork(new AccessDeniedError());
    if (input.backgroundPaused)
      yield* step(() =>
        discardObservations(
          db,
          and(eq(userAgents.userId, userId), eq(userAgents.homeDeviceId, device.id)),
        ),
      );
    yield* step(() => changed(db, false));
    return null;
  });
  /** The agent and its actor are created together, so every agent has its actor. */
  async function createAgent(
    values: Omit<typeof userAgents.$inferInsert, "id" | "userId" | "organizationId" | "avatarCode">,
    deviceId?: string,
  ) {
    const organization = await memberOrganization();
    const homeDeviceId = (await targetDevice(deviceId))?.id ?? null;
    const id = newId();
    return db.transaction(async (tx) => {
      if (values.isDefault) await clearDefault(tx);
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
    async listDevices() {
      const rows = await db
        .select({
          id: desktopDevices.id,
          name: desktopDevices.name,
          platform: desktopDevices.platform,
          lastSeenAt: desktopDevices.lastSeenAt,
          online: deviceOnline,
          backgroundPaused: desktopDevices.backgroundPaused,
          installationId: desktopDevices.installationId,
        })
        .from(desktopDevices)
        .where(eq(desktopDevices.userId, userId))
        .orderBy(desc(desktopDevices.lastSeenAt), desktopDevices.id);
      return rows.map(({ installationId: key, ...device }) => ({
        ...device,
        current: key === installationId,
      }));
    },
    async list(options: ListAgentsInput = {}): Promise<AgentCatalog> {
      const organization = options.allOrganizations
        ? undefined
        : eq(userAgents.organizationId, activeOrganization());
      const rows = await db
        .select({
          agent: userAgents,
          device: {
            id: desktopDevices.id,
            name: desktopDevices.name,
            online: deviceOnline,
            backgroundPaused: desktopDevices.backgroundPaused,
          },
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
      const current = await currentDevice();
      return {
        agents: rows.map((row) => configuration(row.agent)),
        runSettings: rows.map(({ agent, device }) => ({
          agentId: agent.id,
          homeDevice: device?.id ? { ...device, current: device.id === current?.id } : null,
          proactiveEnabled: agent.proactiveEnabled,
        })),
      };
    },
    async saveAgent(
      input: SaveAgentValues,
      creation?: { proactiveEnabled: boolean },
    ): Promise<AgentConfiguration> {
      const { id } = input;
      if (id && input.homeDeviceId)
        throw new ValidationError("Change the desktop in Running settings.");
      const values = {
        name: input.name.trim(),
        instructions: input.instructions,
        harness: input.harness,
        model: input.model ?? null,
        memoryModel: input.memoryModel ?? null,
        maxConcurrentTurns: input.maxConcurrentTurns,
        executionLimits: input.executionLimits,
        enabled: input.enabled,
        isDefault: input.isDefault,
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
          const [updated] = await db.transaction(async (tx) => {
            if (input.isDefault) await clearDefault(tx);
            const updated = await tx
              .update(userAgents)
              .set(values)
              .where(ownAgent(id))
              .returning({
                ...getTableColumns(userAgents),
                previousName: sql<string>`old.name`,
                previousEnabled: sql<boolean>`old.enabled`,
                limitsChanged: sql<boolean>`old.execution_limits is distinct from new.execution_limits`,
              });
            if (!updated.length) throw new AccessDeniedError();
            return updated;
          });
          if (updated) {
            const { previousName, previousEnabled, limitsChanged, ...current } = updated;
            if (limitsChanged) {
              effectsFor(db).hint({
                audience: realtimeKeys.user(userId),
                domain: "agent-work",
                workOrganizationId: current.organizationId,
              });
              await refreshLimitWarnings(db, current.id);
            }
            shown = previousName !== current.name || previousEnabled !== current.enabled;
            enabledChanged = previousEnabled !== current.enabled;
            row = current;
          }
        } else
          [row] = await createAgent(
            { ...values, proactiveEnabled: creation?.proactiveEnabled },
            input.homeDeviceId,
          );
      } catch (error) {
        if (!(error instanceof Error)) throw error;
        agentSaveError(error);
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
     * Moves the agent to the selected desktop. Its folder stays on the old device and
     * its live turns there end now.
     */
    setHomeDevice(id: string, deviceId?: string): Promise<null> {
      return runWorkflow(setHomeDevice(id, deviceId));
    },
    saveTriggers(input: SaveAgentTriggersInput): Promise<null> {
      return runWorkflow(saveTriggers(input));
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
          .set({ deletedAt: new Date(), enabled: false, isDefault: false })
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
        await endAgentParticipations(tx, id);
        await changed(tx);
        return null;
      });
    },
  };
}
