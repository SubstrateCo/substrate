import { generateAvatarCode } from "@substrate/agent-avatars/config";
import {
  agentAvatarCode,
  type SaveAgentTriggersInput,
  type AgentCatalog,
  type AgentConfiguration,
  type AgentView,
  type UpdateAgentValues,
  type SaveAgentValues,
  type AgentKind,
  type ListAgentsInput,
} from "@substrate/contracts/agents";
import type { CreateExternalAssistantValues } from "@substrate/contracts/external-assistants";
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
import { AccessDeniedError, mapPostgresError, ValidationError } from "../../errors";
import { discardInferredReplies, discardObservations } from "../agent-work/admission/activity";
import { endMovedLeasesEffect } from "../agent-work/host/leases/lease";
import { refreshLimitWarnings } from "../agent-work/owner/execution-limits";
import { cancelAgentRequests } from "../agent-work/requests/decisions";
import { endAgentTurns, endDeletedAgentWork } from "../agent-work/turns/stop";
import { failWork, runWorkflow, step } from "../agent-work/workflow";
import {
  createExternalAssistantRepository,
  endExternalConnection,
  externalAgentView,
  externalConnectionColumns,
  joinExternalConnection,
  updateExternalConnection,
} from "../external-assistants/identity/repository";
import { endAgentParticipations } from "../messaging/conversations/agent-memberships";
import { deleteAgentDirectMessages } from "../messaging/conversations/direct-messages/agent-dms";
import { agentRefreshHints } from "../realtime/routing";
import { and, desc, eq, exists, getTableColumns, isNull, sql, type SQL } from "drizzle-orm";
import { Effect } from "effect";

function configuration(row: typeof userAgents.$inferSelect): AgentConfiguration {
  const result: AgentConfiguration = {
    kind: "harness",
    id: row.id,
    organizationId: row.organizationId,
    avatar: row.avatarCode,
    name: row.name,
    instructions: row.instructions,
    // SAFETY: called for harness agents only, and a harness agent has a harness
    // (user_agents_kind_check).
    harness: row.harness as HarnessKind,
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
 * Whose agent a write may change: the owner's, of `kind` when given, and with `organizationId`
 * there only.
 */
export interface AgentOwner {
  userId: string;
  kind?: AgentKind;
  organizationId?: string;
}

const ownedBy = (owner: AgentOwner, id: string) =>
  and(
    eq(userAgents.id, id),
    eq(userAgents.userId, owner.userId),
    owner.kind ? eq(userAgents.kind, owner.kind) : undefined,
    owner.organizationId ? eq(userAgents.organizationId, owner.organizationId) : undefined,
    isNull(userAgents.deletedAt),
  );

export function agentSaveError(error: Error): never {
  return mapPostgresError(error, {
    uniqueConstraint: {
      user_agents_workspace_name_unique: "Agent name already taken in this workspace.",
      user_agents_default_unique: "Your default agent changed. Try again.",
    },
  });
}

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
      limitsChanged: sql<boolean>`old.execution_limits is distinct from new.execution_limits`,
    })
    .catch(agentSaveError);
  if (!updated) throw new AccessDeniedError();
  const { previousName, previousEnabled, previousAvatar, limitsChanged, ...row } = updated;
  if (limitsChanged) {
    effectsFor(db).hint({
      audience: realtimeKeys.user(row.userId),
      domain: "agent-work",
      workOrganizationId: row.organizationId,
    });
    await refreshLimitWarnings(db, row.id);
  }
  const shown =
    previousName !== row.name ||
    previousEnabled !== row.enabled ||
    previousAvatar !== row.avatarCode;
  if (previousEnabled !== row.enabled && !row.deletedAt)
    effectsFor(db).track({
      event: row.enabled ? "agent_enabled" : "agent_disabled",
      id: crypto.randomUUID(),
      timestamp: new Date(),
      userId: row.userId,
      organizationId: row.organizationId,
      properties: { agent_id: row.id },
    });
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
      name: values.name.trim(),
      id,
      userId: owner.userId,
      organizationId: owner.organizationId,
      avatarCode: generateAvatarCode(id),
    })
    .returning()
    .catch(agentSaveError);
  await createActor(tx, { organizationId: owner.organizationId, type: "agent", userAgentId: id });
  effectsFor(tx).track({
    event: "agent_created",
    id,
    timestamp: new Date(),
    userId: owner.userId,
    organizationId: owner.organizationId,
    properties: { agent_id: id, enabled: row!.enabled },
  });
  return row!;
}

/**
 * Removes an owner's agent of either kind: it is marked deleted and off, its work ends, its pending
 * requests are cancelled, and its direct conversations are deleted. Its actor stays, so the
 * messages it wrote keep their author. In the caller's transaction.
 */
export async function removeOwnAgent(tx: DatabaseExecutor, owner: AgentOwner, id: string) {
  const { row } = await writeOwnAgent(tx, owner, id, {
    deletedAt: new Date(),
    enabled: false,
    isDefault: false,
  });
  effectsFor(tx).track({
    event: "agent_deleted",
    id: row.id,
    timestamp: new Date(),
    userId: row.userId,
    organizationId: row.organizationId,
    properties: { agent_id: row.id },
  });
  await endDeletedAgentWork(tx, row.id);
  // Its owner can no longer decide what it asked: nothing would receive the result.
  await cancelAgentRequests(tx, {
    userAgentId: row.id,
    userId: row.userId,
    organizationId: row.organizationId,
  });
  await deleteAgentDirectMessages(tx, owner.userId, row.id);
  await endAgentParticipations(tx, row.id);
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
  /** An owner's agent of either kind. */
  const anyOwner: AgentOwner = { userId };
  /**
   * The owner's agents of both kinds, with each external agent's connection, in one statement.
   * The workspace name rides on it: one join on the organization's key.
   */
  function selectAgents(tx: DatabaseExecutor, where: SQL | undefined) {
    return joinExternalConnection(
      tx
        .select({
          agent: userAgents,
          organizationName: organization.name,
          device: {
            id: desktopDevices.id,
            name: desktopDevices.name,
            online: deviceOnline,
            backgroundPaused: desktopDevices.backgroundPaused,
            oneTaskAtATime: desktopDevices.oneTaskAtATime,
          },
          ...externalConnectionColumns,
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
        .$dynamic(),
    ).where(and(eq(userAgents.userId, userId), isNull(userAgents.deletedAt), where));
  }
  type AgentRow = Awaited<ReturnType<typeof selectAgents>>[number];
  function view(row: AgentRow): AgentView {
    if (row.agent.kind === "harness") return configuration(row.agent);
    if (!row.connection) throw new AccessDeniedError();
    return externalAgentView(
      row.agent,
      row.connection,
      row.credential,
      row.signalUrl,
      row.webhook,
      row.eventSubscriptions,
    );
  }
  /** One of the owner's agents of either kind, as the list shows it. One statement. */
  async function read(tx: DatabaseExecutor, id: string) {
    const [row] = await selectAgents(tx, eq(userAgents.id, id));
    if (!row) throw new AccessDeniedError();
    return view(row);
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
  async function clearDefault(tx: DatabaseExecutor) {
    await tx
      .update(userAgents)
      .set({ isDefault: false })
      .where(and(eq(userAgents.userId, userId), harnessAgent, eq(userAgents.isDefault, true)));
  }
  const updateOwnAgent = Effect.fn("updateOwnAgent")(function* (
    id: string,
    values: Partial<typeof userAgents.$inferInsert>,
  ) {
    yield* step(() => writeOwnAgent(db, harnessOwner, id, values));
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
        .set(
          "oneTaskAtATime" in input
            ? { oneTaskAtATime: input.oneTaskAtATime }
            : { backgroundPaused: input.backgroundPaused },
        )
        .where(
          and(
            eq(desktopDevices.id, input.deviceId),
            eq(desktopDevices.userId, userId),
            exists(
              db
                .select({ id: userAgents.id })
                .from(userAgents)
                .where(
                  and(
                    ownedBy(harnessOwner, input.agentId),
                    eq(userAgents.homeDeviceId, input.deviceId),
                  ),
                ),
            ),
          ),
        )
        .returning({ id: desktopDevices.id }),
    );
    if (!device) return yield* failWork(new AccessDeniedError());
    if ("backgroundPaused" in input && input.backgroundPaused)
      yield* step(() =>
        discardObservations(
          db,
          and(eq(userAgents.userId, userId), eq(userAgents.homeDeviceId, device.id)),
        ),
      );
    yield* step(() => changed(db, false));
    return null;
  });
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
    /**
     * The owner's agents of both kinds, in the active workspace or in all. Run settings are a
     * harness agent's only. The server adds its own URL (`AgentCatalog.serverUrl`).
     */
    async list(options: ListAgentsInput = {}): Promise<Omit<AgentCatalog, "serverUrl">> {
      const inWorkspace = options.allOrganizations
        ? undefined
        : eq(userAgents.organizationId, activeOrganization());
      // IDs are UUIDv7: this is creation order.
      const rows = await selectAgents(db, inWorkspace).orderBy(userAgents.id);
      const harnessRows = rows.filter((row) => row.agent.kind === "harness");
      const current = await currentDevice();
      const organizations = new Map(
        rows.map((row) => [row.agent.organizationId, row.organizationName]),
      );
      return {
        agents: rows.map(view),
        organizations: [...organizations].map(([id, name]) => ({ id, name })),
        runSettings: harnessRows.map(({ agent, device }) => ({
          agentId: agent.id,
          homeDevice: device?.id ? { ...device, current: device.id === current?.id } : null,
          proactiveEnabled: agent.proactiveEnabled,
        })),
      };
    },
    /** A new harness agent of the active workspace. `updateAgent` changes it later. */
    async saveAgent(
      input: SaveAgentValues,
      creation?: { proactiveEnabled: boolean },
    ): Promise<AgentConfiguration> {
      const workspace = { userId, organizationId: activeOrganization() };
      const homeDeviceId = (await targetDevice(input.homeDeviceId))?.id ?? null;
      const row = await db.transaction(async (tx) => {
        if (input.isDefault) await clearDefault(tx);
        return insertOwnAgent(tx, workspace, {
          name: input.name,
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
          proactiveEnabled: creation?.proactiveEnabled,
          homeDeviceId,
        });
      });
      if (row.enabled) effectsFor(db).routinesChanged();
      await changed(db);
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
    /**
     * Connects another provider's assistant as an external agent of the active workspace: the agent
     * row and actor (`insertOwnAgent`) and its connection.
     */
    createExternal(input: CreateExternalAssistantValues): Promise<AgentView> {
      return createExternalAssistantRepository(db, userId, activeOrganization()).create(input);
    },
    /**
     * Changes only the supplied fields of an agent of either kind: every settings change, both
     * kinds' shared fields and each kind's own. An external agent's account label and the end of
     * its event subscriptions are its connection's side. Turning an agent off keeps its requests.
     */
    async updateAgent(input: UpdateAgentValues): Promise<AgentView> {
      const values: Partial<typeof userAgents.$inferInsert> = {};
      if (input.name !== undefined) values.name = input.name.trim();
      if (input.instructions !== undefined) values.instructions = input.instructions;
      if (input.enabled !== undefined) values.enabled = input.enabled;
      if (input.disabledApps !== undefined) values.disabledApps = input.disabledApps;
      if (input.avatar !== undefined) {
        if (!agentAvatarCode.safeParse(input.avatar).success)
          throw new ValidationError("Choose a look from the avatar picker.");
        values.avatarCode = input.avatar;
      }
      const harnessValues: Partial<typeof userAgents.$inferInsert> = {};
      if (input.harness !== undefined) harnessValues.harness = input.harness;
      if (input.isDefault !== undefined) harnessValues.isDefault = input.isDefault;
      if (input.executionLimits !== undefined)
        harnessValues.executionLimits = input.executionLimits;
      if (input.model !== undefined) harnessValues.model = input.model;
      if (input.memoryModel !== undefined) harnessValues.memoryModel = input.memoryModel;
      if (input.maxConcurrentTurns !== undefined)
        harnessValues.maxConcurrentTurns = input.maxConcurrentTurns;
      if (input.substrateGuide !== undefined) harnessValues.substrateGuide = input.substrateGuide;
      const forHarness = Object.keys(harnessValues).length > 0;
      const forExternal = input.label !== undefined;
      if (forHarness && forExternal)
        throw new ValidationError("An agent has either a runtime or an account label.");
      // A kind's own fields are written only to an agent of that kind.
      let owner = anyOwner;
      if (forHarness) owner = harnessOwner;
      if (forExternal) owner = { userId, kind: "external" };
      const write = { ...values, ...harnessValues };
      let shown = false;
      let kind: AgentKind;
      if (Object.keys(write).length) {
        const written = input.isDefault
          ? await db.transaction(async (tx) => {
              await clearDefault(tx);
              return writeOwnAgent(tx, owner, input.id, write);
            })
          : await writeOwnAgent(db, owner, input.id, write);
        ({ shown } = written);
        kind = written.row.kind;
      } else kind = (await read(db, input.id)).kind;
      if (forExternal && kind !== "external")
        throw new ValidationError("Only an external agent has an account label.");
      if (kind === "external") await updateExternalConnection(db, input.id, input);
      else if (input.enabled === false) await endAgentTurns(db, input.id);
      else if (input.enabled) effectsFor(db).routinesChanged();
      await changed(db, shown);
      return read(db, input.id);
    },
    /** Removes an agent of either kind; an external agent's connection ends with it. */
    async deleteAgent(id: string): Promise<null> {
      return db.transaction(async (tx) => {
        const row = await removeOwnAgent(tx, anyOwner, id);
        if (row.kind === "external") await endExternalConnection(tx, row);
        await changed(tx);
        return null;
      });
    },
  };
}
