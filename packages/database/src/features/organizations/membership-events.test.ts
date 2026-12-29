import { member } from "../../core/organizations/schema";
import { createDevicePlatformRepository } from "../../device-platform";
import { ownedAgent } from "../../testing/agent-work/agents";
import { insertTurn, routineTurn } from "../../testing/agent-work/turns";
import { setupDatabase } from "../../testing/database/database";
import { agentTurns } from "../agent-work/turns/turns.schema";
import { processMembershipChangeWithDevices } from "./membership-events";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();

test("membership deletion fences the removed owner's device and ends only their lease", async () => {
  const devices = createDevicePlatformRepository(f.db);
  async function runningDevice(userId: string, organizationIds: string[]) {
    const agent = await ownedAgent(f, userId, `${userId} agent`);
    const { result } = await devices.localPair(userId, {
      installationId: agent.identity.installationId,
      name: agent.device.name,
      platform: "win32",
      deviceKind: "desktop_bundled",
      protocolVersion: 1,
      runtimeVersion: "1.0.0",
      capabilities: { harnesses: ["claude"], interfacePreview: false, filesystemBrowse: true },
      publicKeyThumbprint: userId.padEnd(43, "a"),
      organizationIds,
    });
    const turn = await insertTurn(f.db, agent, routineTurn(null));
    return { ...result, installationId: agent.identity.installationId, turn };
  }

  await f.db
    .insert(member)
    .values({ id: crypto.randomUUID(), userId: "alice", organizationId: f.orgB });
  const alice = await runningDevice("alice", [f.orgA, f.orgB]);
  const bob = await runningDevice("bob", [f.orgA]);
  const otherAgent = await ownedAgent(f, "alice", "Other agent", f.orgB, {
    installationId: alice.installationId,
  });
  const otherTurn = await insertTurn(f.db, otherAgent, routineTurn(null));
  await f.db
    .delete(member)
    .where(and(eq(member.organizationId, f.orgA), eq(member.userId, "alice")));
  expect(await devices.organizations(alice.deviceId)).toEqual([f.orgB]);
  const committed = await processMembershipChangeWithDevices(
    f.db,
    "membership.deleted",
    "alice",
    f.orgA,
  );
  expect(committed.result).toEqual([alice.deviceId]);

  expect(await devices.organizations(bob.deviceId)).toEqual([f.orgA]);
  expect((await devices.owned("bob", bob.deviceId)).runtimeEpoch).toBe(bob.runtimeEpoch);
  for (const turn of [bob.turn, otherTurn]) {
    const [retained] = await f.db.select().from(agentTurns).where(eq(agentTurns.id, turn.id));
    expect(retained).toMatchObject({
      status: "running",
      leaseDeviceId: turn.leaseDeviceId,
      leaseExpiresAt: turn.leaseExpiresAt,
    });
  }
  const [ended] = await f.db.select().from(agentTurns).where(eq(agentTurns.id, alice.turn.id));
  expect(ended?.status).toBe("interrupted");
  expect((await devices.owned("alice", alice.deviceId)).runtimeEpoch).toBe(alice.runtimeEpoch + 1);
});

test("a stale deletion after rejoining keeps the current device session and lease", async () => {
  const agent = await ownedAgent(f);
  const turn = await insertTurn(f.db, agent, routineTurn(null));
  const committed = await processMembershipChangeWithDevices(
    f.db,
    "membership.deleted",
    "alice",
    f.orgA,
  );
  expect(committed.result).toEqual([]);
  const device = await createDevicePlatformRepository(f.db).owned("alice", agent.device.id);
  expect(device.runtimeEpoch).toBe(agent.device.runtimeEpoch);
  const [retained] = await f.db.select().from(agentTurns).where(eq(agentTurns.id, turn.id));
  expect(retained?.status).toBe("running");
});

test("only deletion fences active devices, including those without a live lease", async () => {
  const devices = createDevicePlatformRepository(f.db);
  const active = await ownedAgent(f);
  const revoked = await ownedAgent(f, "alice", "Retired");
  await devices.revoke("alice", revoked.device.id);
  const before = await devices.owned("alice", revoked.device.id);
  const change = (type: "membership.created" | "membership.deleted") =>
    processMembershipChangeWithDevices(f.db, type, "alice", f.orgB);

  expect((await change("membership.created")).result).toEqual([]);
  expect((await change("membership.deleted")).result).toEqual([active.device.id]);
  expect((await devices.owned("alice", active.device.id)).runtimeEpoch).toBe(
    active.device.runtimeEpoch + 1,
  );
  expect((await devices.owned("alice", revoked.device.id)).runtimeEpoch).toBe(before.runtimeEpoch);
});
