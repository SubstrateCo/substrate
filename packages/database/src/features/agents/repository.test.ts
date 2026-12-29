import type { UpdateAgentValues } from "@substrate/contracts/agents";
import { realtimeKeys, type RealtimeHint } from "@substrate/contracts/realtime";

import { userAgentActor } from "../../core/actors/provisioning/provisioning";
import { actors } from "../../core/actors/schema";
import { userAgents } from "../../core/actors/user-agents.schema";
import { user } from "../../core/authentication/schema";
import { deviceOrganizationGrants } from "../../core/devices/grants.schema";
import { desktopDevices } from "../../core/devices/schema";
import { commit } from "../../core/effects";
import { AccessDeniedError, ConflictError, ValidationError } from "../../errors";
import { createRepositories } from "../../repositories";
import {
  messagingConversations,
  messagingMessages,
  messagingParticipants,
  member,
} from "../../schema";
import { ownedAgent } from "../../testing/agent-work/agents";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { createAgentRepository } from "./repository";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const agent = {
  name: "Helper",
  instructions: "Help",
  harness: "opencode" as const,
  enabled: true,
  disabledApps: [],
  substrateGuide: true,
  maxConcurrentTurns: 3,
};
const agents = (userId = "alice", organizationId: string | null = f.orgA) =>
  createAgentRepository(f.db, userId, undefined, organizationId);
const harnessAgents = async (userId = "alice") =>
  (await agents(userId).list()).agents.filter((item) => item.kind === "harness");

test("selecting a default clears the previous default and omitted settings preserve it", async () => {
  const first = await agents().saveAgent({ ...agent, isDefault: true });
  const second = await agents().saveAgent({ ...agent, name: "Second" });
  await agents().updateAgent({ id: second.id, isDefault: true });
  expect((await harnessAgents()).map(({ id, isDefault }) => ({ id, isDefault }))).toEqual(
    expect.arrayContaining([
      { id: first.id, isDefault: false },
      { id: second.id, isDefault: true },
    ]),
  );
  expect(await agents().updateAgent({ id: second.id, name: "Second" })).toMatchObject({
    isDefault: true,
  });
  await agents().updateAgent({ id: second.id, isDefault: false });
  expect((await harnessAgents()).every((item) => !item.isDefault)).toBe(true);
});

test("external assistants cannot replace the default or use harness run settings", async () => {
  const first = await agents().saveAgent({ ...agent, isDefault: true });
  const external = await agents().createExternal({ provider: "muse", name: "Muse" });
  const id = external.id;
  expect(await rejection(agents().updateAgent({ id, isDefault: true }))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(
    await rejection(agents().saveTriggers({ agentId: id, proactiveEnabled: false })),
  ).toBeInstanceOf(AccessDeniedError);
  const catalog = await agents().list();
  expect(catalog.agents).toContainEqual(expect.objectContaining({ id: first.id, isDefault: true }));
  expect(catalog.runSettings.map((settings) => settings.agentId)).toEqual([first.id]);
});

test("failed or unauthorized saves do not clear a user's default", async () => {
  const first = await agents().saveAgent({ ...agent, isDefault: true });
  const second = await agents().saveAgent({ ...agent, name: "Second" });
  const bob = await agents("bob").saveAgent({ ...agent, name: "Bob", isDefault: true });
  expect(
    await rejection(agents("bob").updateAgent({ id: second.id, isDefault: true })),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(agents().updateAgent({ name: first.name, id: second.id, isDefault: true })),
  ).toBeInstanceOf(ConflictError);
  expect(await rejection(agents().saveAgent({ ...agent, isDefault: true }))).toBeInstanceOf(
    ConflictError,
  );
  expect((await harnessAgents()).find((item) => item.id === first.id)?.isDefault).toBe(true);
  expect((await harnessAgents("bob")).find((item) => item.id === bob.id)?.isDefault).toBe(true);
});

test("direct writes cannot set a second default for the same user", async () => {
  await agents().saveAgent({ ...agent, isDefault: true });
  const second = await agents().saveAgent({ ...agent, name: "Second" });
  expect(
    await rejection(
      f.db.update(userAgents).set({ isDefault: true }).where(eq(userAgents.id, second.id)),
    ),
  ).toMatchObject({ cause: { code: "23505" } });
});

test("defaults belong to the user across workspaces and deletion clears the flag", async () => {
  await f.db.insert(member).values({
    id: "alice-b",
    userId: "alice",
    organizationId: f.orgB,
    role: "member",
  });
  const first = await agents().saveAgent({ ...agent, isDefault: true });
  const bob = await agents("bob").saveAgent({ ...agent, name: "Bob", isDefault: true });
  const other = await agents("alice", f.orgB).saveAgent({ ...agent, isDefault: true });
  expect((await harnessAgents()).find((item) => item.id === first.id)?.isDefault).toBe(false);
  expect((await harnessAgents("bob")).find((item) => item.id === bob.id)?.isDefault).toBe(true);
  await agents().deleteAgent(other.id);
  const [deleted] = await f.db.select().from(userAgents).where(eq(userAgents.id, other.id));
  expect(deleted?.isDefault).toBe(false);
});

test("concurrent default selections cannot leave two defaults", async () => {
  const first = await agents().saveAgent(agent);
  const second = await agents().saveAgent({ ...agent, name: "Second" });
  const results = await Promise.allSettled([
    agents().updateAgent({ id: first.id, isDefault: true }),
    agents().updateAgent({ id: second.id, isDefault: true }),
  ]);
  expect(results.some((result) => result.status === "fulfilled")).toBe(true);
  expect((await harnessAgents()).filter((item) => item.isDefault)).toHaveLength(1);
});

test("agent analytics record creation, real enabled changes and deletion, without instructions", async () => {
  const owner = (
    await createRepositories(f.db).forOwnerSession({
      userId: "alice",
      organizationId: f.orgA,
    })
  ).agents;
  const created = await owner.saveAgent(agent);
  expect(created.analytics).toMatchObject([
    {
      event: "agent_created",
      userId: "alice",
      organizationId: f.orgA,
      properties: { agent_id: created.result.id, enabled: true },
    },
  ]);
  expect(
    (await owner.updateAgent({ id: created.result.id, enabled: true })).analytics,
  ).toBeUndefined();
  expect(
    (await owner.updateAgent({ id: created.result.id, enabled: false })).analytics,
  ).toMatchObject([{ event: "agent_disabled", properties: { agent_id: created.result.id } }]);
  expect(
    (await owner.updateAgent({ id: created.result.id, enabled: true })).analytics,
  ).toMatchObject([{ event: "agent_enabled", properties: { agent_id: created.result.id } }]);
  expect((await owner.deleteAgent(created.result.id)).analytics).toMatchObject([
    { event: "agent_deleted", properties: { agent_id: created.result.id } },
  ]);
  expect(JSON.stringify(created.analytics)).not.toContain(agent.instructions);
});

test("changing an agent writes only its configuration fields", async () => {
  const owner = agents();
  const saved = await owner.saveAgent(agent);
  const extra = { userId: "bob", deletedAt: new Date(), homeDeviceId: crypto.randomUUID() };
  await owner.updateAgent({ ...extra, id: saved.id, name: "Renamed" });
  const [row] = await f.db.select().from(userAgents).where(eq(userAgents.id, saved.id));
  expect(row).toMatchObject({
    name: "Renamed",
    userId: "alice",
    deletedAt: null,
    homeDeviceId: null,
  });
});

test("a new agent gets its actor in its workspace, even when it starts disabled", async () => {
  for (const enabled of [true, false]) {
    const saved = await agents().saveAgent({ ...agent, name: `Helper ${enabled}`, enabled });
    expect((await agents().list()).runSettings).toContainEqual(
      expect.objectContaining({ agentId: saved.id, proactiveEnabled: true }),
    );
    expect(
      await f.db
        .select({ organizationId: actors.organizationId, type: actors.type })
        .from(actors)
        .where(eq(actors.userAgentId, saved.id)),
    ).toEqual([{ organizationId: f.orgA, type: "agent" }]);
  }
  const owner = await agents().saveAgent(agent);
  expect(
    (await userAgentActor(f.db, { organizationId: f.orgA, userId: "alice", userAgentId: owner.id }))
      .userAgentId,
  ).toBe(owner.id);
});

test("agent names are trimmed and unique across owners in a workspace", async () => {
  const saved = await agents().saveAgent({ ...agent, name: " Jarvis " });
  expect(saved.name).toBe("Jarvis");
  for (const owner of ["alice", "bob"]) {
    const error = await rejection(agents(owner).saveAgent({ ...agent, name: "\tjarvis\u00a0" }));
    expect(error).toBeInstanceOf(ConflictError);
    expect(error.message).toBe("Agent name already taken in this workspace.");
  }
  const other = await agents("bob").saveAgent({ ...agent, name: "Other" });
  expect(
    await rejection(agents("bob").updateAgent({ id: other.id, name: "JARVIS" })),
  ).toBeInstanceOf(ConflictError);
  expect((await agents("bob").list()).agents[0]?.name).toBe("Other");
  expect((await agents().updateAgent({ id: saved.id, name: "jarvis" })).name).toBe("jarvis");
});

test("names can repeat across workspaces and are released only on deletion", async () => {
  const saved = await agents().saveAgent({ ...agent, enabled: false });
  expect(await rejection(agents("bob").saveAgent(agent))).toBeInstanceOf(ConflictError);
  await f.db.insert(member).values({
    id: "alice-b",
    userId: "alice",
    organizationId: f.orgB,
    role: "member",
  });
  expect((await agents("alice", f.orgB).saveAgent(agent)).name).toBe(agent.name);
  await agents().deleteAgent(saved.id);
  const replacement = await agents("bob").saveAgent(agent);
  expect(replacement.name).toBe(agent.name);
  expect(
    await rejection(
      f.db.update(userAgents).set({ deletedAt: null }).where(eq(userAgents.id, saved.id)),
    ),
  ).toMatchObject({ cause: { code: "23505" } });
});

test("concurrent creates and renames cannot claim the same workspace name", async () => {
  const creates = await Promise.allSettled([
    agents().saveAgent({ ...agent, name: "Jarvis" }),
    agents("bob").saveAgent({ ...agent, name: "jarvis" }),
  ]);
  expect(creates.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  expect(creates.filter((result) => result.status === "rejected")).toEqual([
    expect.objectContaining({ reason: expect.any(ConflictError) }),
  ]);
  const first = await agents().saveAgent({ ...agent, name: "First" });
  const second = await agents("bob").saveAgent({ ...agent, name: "Second" });
  const renames = await Promise.allSettled([
    agents().updateAgent({ id: first.id, name: "Renamed" }),
    agents("bob").updateAgent({ id: second.id, name: "renamed" }),
  ]);
  expect(renames.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  expect(renames.filter((result) => result.status === "rejected")).toEqual([
    expect.objectContaining({ reason: expect.any(ConflictError) }),
  ]);
});

test("direct writes cannot bypass name normalization", async () => {
  await agents().saveAgent({ ...agent, name: "Jarvis" });
  const other = await agents("bob").saveAgent({ ...agent, name: "Other" });
  expect(
    await rejection(
      f.db.update(userAgents).set({ name: "\tJARVIS\u00a0" }).where(eq(userAgents.id, other.id)),
    ),
  ).toMatchObject({ cause: { code: "23505" } });
});

test("only the owner changes a live agent's avatar code", async () => {
  const owner = agents();
  const saved = await owner.saveAgent(agent);
  const chosen = saved.avatar === "131005" ? "141005" : "131005";
  expect((await owner.updateAgent({ id: saved.id, avatar: chosen })).avatar).toBe(chosen);
  expect((await owner.list()).agents[0]?.avatar).toBe(chosen);
  expect((await owner.updateAgent({ id: saved.id, name: "Helper" })).avatar).toBe(chosen);
  expect(
    await rejection(agents("bob").updateAgent({ id: saved.id, avatar: saved.avatar })),
  ).toBeInstanceOf(AccessDeniedError);
  expect((await owner.list()).agents[0]?.avatar).toBe(chosen);
  await owner.deleteAgent(saved.id);
  expect(await rejection(owner.updateAgent({ id: saved.id, avatar: saved.avatar }))).toBeInstanceOf(
    AccessDeniedError,
  );
  const [row] = await f.db.select().from(userAgents).where(eq(userAgents.id, saved.id));
  expect(row?.avatarCode).toBe(chosen);
});

test("a new agent belongs to the active workspace, which its owner must be a member of", async () => {
  await f.db.insert(user).values({ id: "solo", name: "Solo", email: "solo@example.com" });
  expect(await rejection(agents("solo").saveAgent(agent))).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(agents("alice", null).saveAgent(agent))).toBeInstanceOf(ValidationError);
  expect(await f.db.select().from(userAgents)).toEqual([]);
  expect(await f.db.select().from(actors).where(eq(actors.type, "agent"))).toEqual([]);
  await f.db.insert(member).values({
    id: "alice-b",
    userId: "alice",
    organizationId: f.orgB,
    role: "member",
  });
  const saved = await agents("alice", f.orgB).saveAgent(agent);
  expect(saved.organizationId).toBe(f.orgB);
  const [row] = await f.db.select().from(userAgents).where(eq(userAgents.id, saved.id));
  expect(row?.organizationId).toBe(f.orgB);
  const moved = await agents("alice", f.orgA).updateAgent({ id: saved.id, name: "Moved" });
  expect(moved.organizationId).toBe(f.orgB);
});

test("agent lists show the active workspace's agents unless all workspaces are asked for", async () => {
  await f.db.insert(member).values({
    id: "alice-b",
    userId: "alice",
    organizationId: f.orgB,
    role: "member",
  });
  const inA = await agents("alice", f.orgA).saveAgent({ ...agent, name: "A" });
  const inB = await agents("alice", f.orgB).saveAgent({ ...agent, name: "B" });
  const ids = (catalog: Awaited<ReturnType<ReturnType<typeof agents>["list"]>>) =>
    catalog.agents.map(({ id, organizationId }) => ({ id, organizationId }));
  expect(ids(await agents("alice", f.orgA).list())).toEqual([
    { id: inA.id, organizationId: f.orgA },
  ]);
  const everywhere = await agents("alice", null).list({ allOrganizations: true });
  expect(ids(everywhere)).toEqual(
    expect.arrayContaining([
      { id: inA.id, organizationId: f.orgA },
      { id: inB.id, organizationId: f.orgB },
    ]),
  );
  expect(everywhere.runSettings.map(({ agentId }) => agentId).sort()).toEqual(
    [inA.id, inB.id].sort(),
  );
  expect(await rejection(agents("alice", null).list())).toBeInstanceOf(ValidationError);
});

test("owners cannot read or change each other's agents", async () => {
  const owner = agents();
  const other = agents("bob");
  const saved = await owner.saveAgent(agent);
  expect(saved).toMatchObject({
    disabledApps: [],
    substrateGuide: true,
    executionLimits: { starts: 24, minutes: 60, tools: 128, proposals: 4, reviewedProposals: 8 },
  });
  const executionLimits = { ...saved.executionLimits, starts: 2, tools: null };
  await rejection(other.updateAgent({ id: saved.id, executionLimits }));
  expect((await other.list()).agents).toEqual([]);
  await rejection(other.updateAgent({ id: saved.id, name: "Changed" }));
  await rejection(other.deleteAgent(saved.id));
  expect((await owner.list()).agents[0]?.name).toBe("Helper");
  const updated = await owner.updateAgent({
    id: saved.id,
    name: "Updated",
    model: "test-model",
    memoryModel: "memory-model",
    enabled: false,
    maxConcurrentTurns: 2,
    executionLimits,
    disabledApps: ["tasks"],
    substrateGuide: false,
  });
  expect(updated).toMatchObject({
    id: saved.id,
    name: "Updated",
    model: "test-model",
    memoryModel: "memory-model",
    enabled: false,
    disabledApps: ["tasks"],
    substrateGuide: false,
  });
  expect((await owner.list()).agents[0]).toMatchObject({
    memoryModel: "memory-model",
    maxConcurrentTurns: 2,
    executionLimits,
    disabledApps: ["tasks"],
    substrateGuide: false,
  });
});

test("deletion retains identity and updates cannot restore it", async () => {
  const owner = agents();
  const saved = await owner.saveAgent({
    ...agent,
    model: "old-model",
    memoryModel: "old-memory-model",
  });
  const cleared = await owner.updateAgent({ id: saved.id, model: null, memoryModel: null });
  expect(cleared).not.toHaveProperty("model");
  expect(cleared).not.toHaveProperty("memoryModel");
  await owner.deleteAgent(saved.id);
  expect((await owner.list()).agents).toEqual([]);
  const [retained] = await f.db.select().from(userAgents).where(eq(userAgents.id, saved.id));
  expect(retained?.deletedAt).toBeInstanceOf(Date);
  expect(retained?.enabled).toBe(false);
  await rejection(owner.updateAgent({ id: saved.id, enabled: true }));
});

test("deleting an agent removes its DMs but keeps shared conversations", async () => {
  const agent = await ownedAgent(f);
  const sibling = await ownedAgent(f, "alice", "Sibling");
  const other = await ownedAgent(f, "bob", "Other");
  const alice = f.messaging("alice");
  const dm = await alice.createConversation({ kind: "agent_dm", agentIds: [agent.agentId] });
  const siblingDm = await alice.createConversation({
    kind: "agent_dm",
    agentIds: [sibling.agentId],
  });
  const otherDm = await f.messaging("bob").createConversation({
    kind: "agent_dm",
    agentIds: [other.agentId],
  });
  const channel = await alice.createConversation({
    kind: "channel",
    name: "Shared",
    agentIds: [agent.agentId, sibling.agentId],
  });
  const group = await alice.createConversation({
    kind: "group",
    name: "Shared group",
    agentIds: [agent.agentId, sibling.agentId],
  });
  await alice.sendMessage(dm.id, "Private history");
  await alice.sendMessage(channel.id, "Shared history");

  const owner = await createRepositories(f.db).forOwnerSession({ userId: "alice" });
  const { hints } = await owner.agents.deleteAgent(agent.agentId);

  expect((await alice.listConversations()).map(({ id }) => id)).toEqual(
    expect.arrayContaining([siblingDm.id, channel.id]),
  );
  expect((await f.messaging("bob").listConversations()).map(({ id }) => id)).toContain(otherDm.id);
  const remaining = await f.db.select().from(messagingConversations);
  const remainingIds = remaining.map(({ id }) => id);
  expect(remainingIds).not.toContain(dm.id);
  expect(
    await f.db.select().from(messagingMessages).where(eq(messagingMessages.conversationId, dm.id)),
  ).toEqual([]);
  expect((await alice.listMessages(channel.id)).map(({ body }) => body)).toEqual([
    "Shared history",
  ]);
  for (const conversation of [channel, group]) {
    expect((await alice.listMembers(conversation.id)).map(({ actorId }) => actorId)).not.toContain(
      agent.actorId,
    );
    const ended = await f.db
      .select()
      .from(messagingParticipants)
      .where(eq(messagingParticipants.actorEntityId, agent.actorId));
    expect(ended.find((row) => row.conversationId === conversation.id)).toMatchObject({
      leftAt: expect.any(Date),
      consentedAt: null,
    });
    expect(hints).toContainEqual({
      audience: realtimeKeys.conversation(conversation.id),
      domain: "messaging",
      scope: "members",
    });
  }
  expect((await alice.listMembers(channel.id)).map(({ actorId }) => actorId)).toContain(
    sibling.actorId,
  );
  expect(hints).toEqual(
    expect.arrayContaining([
      {
        audience: realtimeKeys.user("alice"),
        domain: "messaging",
        scope: "removed",
        conversationId: dm.id,
      },
      { audience: realtimeKeys.user("alice"), domain: "context" },
    ]),
  );
  // Only its participants could read the agent's DM; the workspace's lists do not change.
  expect(
    hints.some((hint) => hint.audience[0] === "organization" && hint.domain === "messaging"),
  ).toBe(false);
});

test("agent deletion and DM cleanup roll back together", async () => {
  const agent = await ownedAgent(f);
  const alice = f.messaging("alice");
  const dm = await alice.createConversation({ kind: "agent_dm", agentIds: [agent.agentId] });
  const channel = await alice.createConversation({
    kind: "channel",
    name: "Keep membership",
    agentIds: [agent.agentId],
  });
  await alice.sendMessage(dm.id, "Keep this");
  const failure = new Error("Abort deletion");
  expect(
    await rejection(
      commit(f.db, async (tx) => {
        await createAgentRepository(tx, "alice").deleteAgent(agent.agentId);
        throw failure;
      }),
    ),
  ).toBe(failure);
  expect((await agents().list()).agents.map(({ id }) => id)).toContain(agent.agentId);
  expect((await alice.listMessages(dm.id)).map(({ body }) => body)).toEqual(["Keep this"]);
  expect((await alice.listMembers(channel.id)).map(({ actorId }) => actorId)).toContain(
    agent.actorId,
  );
});

test("a save refreshes names across the workspace only when the name or enabled state changes", async () => {
  const { agentId } = await ownedAgent(f);
  const [row] = await f.db.select().from(userAgents).where(eq(userAgents.id, agentId));
  const owner = await createRepositories(f.db).forOwnerSession({ userId: "alice" });
  const save = async (changes: Omit<UpdateAgentValues, "id">) =>
    (await owner.agents.updateAgent({ id: agentId, ...changes })).hints;
  const ownerOnly: RealtimeHint[] = [{ audience: realtimeKeys.user("alice"), domain: "agents" }];
  const workspace: RealtimeHint = {
    audience: realtimeKeys.organization(f.orgA),
    domain: "profile",
  };
  const hidden = [
    await save({ name: row!.name, enabled: row!.enabled }),
    await save({ instructions: "Help more", maxConcurrentTurns: 2 }),
  ];
  const renamed = await save({ name: "Renamed" });
  const disabled = await save({ name: "Renamed", enabled: false });
  const repeated = await save({ name: "Renamed", enabled: false });
  // Baseline: every save sent the org-wide profile hint, so every member reread names.
  expect(hidden).toEqual([ownerOnly, ownerOnly]);
  expect(renamed).toContainEqual(workspace);
  expect(disabled).toContainEqual(workspace);
  expect(repeated).toEqual(ownerOnly);
});

test("one task at a time is shared on the home desktop and leaves proactive assistance independent", async () => {
  const { agentId, device } = await ownedAgent(f);
  const owner = agents();
  const second = await owner.saveAgent({ ...agent, homeDeviceId: device.id });
  const setting = { agentId, deviceId: device.id, oneTaskAtATime: true };
  await owner.saveTriggers({ agentId, proactiveEnabled: false });
  await owner.saveTriggers(setting);
  expect((await owner.list()).runSettings).toMatchObject([
    {
      agentId,
      proactiveEnabled: false,
      homeDevice: { oneTaskAtATime: true, backgroundPaused: false },
    },
    { agentId: second.id, proactiveEnabled: true, homeDevice: { oneTaskAtATime: true } },
  ]);
  expect(
    await rejection(agents("bob").saveTriggers({ ...setting, oneTaskAtATime: false })),
  ).toBeInstanceOf(AccessDeniedError);
  await owner.saveTriggers({ agentId, proactiveEnabled: true });
  expect((await owner.list()).runSettings[0]).toMatchObject({
    proactiveEnabled: true,
    homeDevice: { oneTaskAtATime: true },
  });
});

test("run settings refresh only the owner's agents, not names across the workspace", async () => {
  const agent = await ownedAgent(f);
  const owner = await createRepositories(f.db).forOwnerSession({ userId: "alice" });
  const { hints } = await owner.agents.saveTriggers({
    agentId: agent.agentId,
    proactiveEnabled: false,
  });
  // Other members see the agent's name and picture; its triggers show only in the owner's list.
  expect(hints).toEqual([{ audience: realtimeKeys.user("alice"), domain: "agents" }]);
});

for (const invalid of [
  "revoked",
  "standalone-no-grant",
  "other-org-grant",
  "other-owner",
] as const) {
  test(`save and home-device moves reject ${invalid} targets`, async () => {
    const original = await agents().saveAgent(agent);
    const [device] = await f.db
      .insert(desktopDevices)
      .values({
        userId: invalid === "other-owner" ? "bob" : "alice",
        installationId: crypto.randomUUID(),
        name: "Target",
        platform: "linux",
        deviceKind: invalid === "standalone-no-grant" ? "standalone_daemon" : "desktop_bundled",
        revokedAt: invalid === "revoked" ? new Date() : null,
      })
      .returning();
    if (invalid === "other-org-grant") {
      await f.db
        .insert(member)
        .values({ id: crypto.randomUUID(), userId: "alice", organizationId: f.orgB });
      await f.db
        .insert(deviceOrganizationGrants)
        .values({ deviceId: device!.id, userId: "alice", organizationId: f.orgB });
    }
    expect(
      await rejection(agents().saveAgent({ ...agent, name: "New", homeDeviceId: device!.id })),
    ).toBeInstanceOf(AccessDeniedError);
    expect(await rejection(agents().setHomeDevice(original.id, device!.id))).toBeInstanceOf(
      AccessDeniedError,
    );
  });
}

test("a standalone device with a workspace grant can be saved and selected as home", async () => {
  const [device] = await f.db
    .insert(desktopDevices)
    .values({
      userId: "alice",
      installationId: crypto.randomUUID(),
      name: "Target",
      platform: "linux",
      deviceKind: "standalone_daemon",
    })
    .returning();
  await f.db
    .insert(deviceOrganizationGrants)
    .values({ deviceId: device!.id, userId: "alice", organizationId: f.orgA });
  const saved = await agents().saveAgent({ ...agent, homeDeviceId: device!.id });
  await agents().setHomeDevice(saved.id, device!.id);
  const [row] = await f.db.select().from(userAgents).where(eq(userAgents.id, saved.id));
  expect(row!.homeDeviceId).toBe(device!.id);
});
