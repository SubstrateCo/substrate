import { interruptionNote } from "@substrate/contracts/agent-work/control";
import { realtimeKeys, type RealtimeHint } from "@substrate/contracts/realtime";

import { deviceOrganizationGrants } from "../../../../core/devices/grants.schema";
import { registerDevice } from "../../../../core/devices/repository";
import { createDevicePlatformRepository } from "../../../../device-platform";
import { AccessDeniedError } from "../../../../errors";
import { measureDatabaseWork } from "../../../../measurement";
import { createRepositories } from "../../../../repositories";
import { agentTurns, agentWorkItems, desktopDevices, user, userAgents } from "../../../../schema";
import { hostFixture, soon } from "../../../../testing/agent-work/host";
import { setupDatabase } from "../../../../testing/database/database";
import { rejection } from "../../../../testing/rejection";
import { heartbeatDevice, renewLeases, sweepExpiredLeases } from "./lease";
import { leaseGraceMs, leaseMs } from "./lease-time";
import { nextAgentSweepAt, sweepAgentLeases, sweepOfflineDevices } from "./sweep";
import { expect, test } from "bun:test";
import { and, eq, sql } from "drizzle-orm";

const f = setupDatabase();

async function claimedTurn() {
  const x = await hostFixture(f);
  await x.alice.sendMessage(x.dm.id, "Summarize the week");
  const [claimed] = await x.claim();
  return { ...x, claimed: claimed! };
}

const recoveryItems = (turnId: string) =>
  f.db
    .select()
    .from(agentWorkItems)
    .where(and(eq(agentWorkItems.source, "recovery")))
    .then((rows) =>
      rows.filter((row) => row.sourceRef.source === "recovery" && row.sourceRef.turnId === turnId),
    );

test("an expired lease of a homed agent waits for its host for ten minutes", async () => {
  const x = await claimedTurn();
  const expired = new Date(Date.now() + leaseMs + 60_000);
  expect(await x.run((tx) => sweepExpiredLeases(tx, expired))).toBe(0);
  expect((await x.turnRow(x.claimed.turn.id)).status).toBe("assigned");
});

test("a turn that never started puts its batch back when its lease is gone for good", async () => {
  const x = await claimedTurn();
  const gone = new Date(Date.now() + leaseMs + leaseGraceMs + 60_000);
  expect(await x.run((tx) => sweepExpiredLeases(tx, gone))).toBe(1);
  expect(await x.turnRow(x.claimed.turn.id)).toMatchObject({
    status: "cancelled",
    leaseDeviceId: null,
  });
  expect((await x.items()).map((item) => [item.status, item.turnId])).toEqual([["pending", null]]);
  expect(await x.claim({}, new Date(gone.getTime() + 1_000))).toHaveLength(1);
});

test("a started turn whose host is gone ends interrupted and resumes in the next turn", async () => {
  const x = await claimedTurn();
  await f.db
    .update(agentTurns)
    .set({ status: "running", startedAt: new Date() })
    .where(eq(agentTurns.id, x.claimed.turn.id));
  const gone = new Date(Date.now() + leaseMs + leaseGraceMs + 60_000);
  await x.run((tx) => sweepExpiredLeases(tx, gone));
  expect(await x.turnRow(x.claimed.turn.id)).toMatchObject({
    status: "interrupted",
    interruption: "app",
  });
  expect((await x.items()).filter((item) => item.source === "owner_message")[0]!.status).toBe(
    "consumed",
  );
  expect((await recoveryItems(x.claimed.turn.id)).map((item) => item.body)).toEqual([
    interruptionNote("app"),
  ]);
});

test("competing sweeps count and hint a lost assignment only once", async () => {
  const x = await claimedTurn();
  const gone = new Date(Date.now() + leaseMs + leaseGraceMs + 60_000);
  const sweeps = await Promise.all([sweepAgentLeases(f.db, gone), sweepAgentLeases(f.db, gone)]);
  expect(sweeps.map((sweep) => sweep.result).sort((a, b) => a - b)).toEqual([0, 1]);
  expect(sweeps.find((sweep) => !sweep.result)?.hints).toEqual([]);
  expect((await x.items()).map((item) => item.status)).toEqual(["pending"]);
});

test("a lost turn with an unconfirmed steered item needs the owner", async () => {
  const x = await claimedTurn();
  await f.db
    .update(agentTurns)
    .set({ status: "running", startedAt: new Date() })
    .where(eq(agentTurns.id, x.claimed.turn.id));
  const session = await x.session({ key: x.claimed.session.key, kind: "dm" });
  const steered = await x.item(session, {
    source: "owner_message",
    messageId: crypto.randomUUID(),
    conversationId: x.dm.id,
    threadId: null,
  });
  await f.db
    .update(agentWorkItems)
    .set({ status: "submitted", steered: true, turnId: x.claimed.turn.id })
    .where(eq(agentWorkItems.id, steered.id));
  await x.run((tx) =>
    sweepExpiredLeases(tx, new Date(Date.now() + leaseMs + leaseGraceMs + 60_000)),
  );
  expect(await x.turnRow(x.claimed.turn.id)).toMatchObject({
    status: "needs_attention",
    attentionReason: "uncertain_input",
  });
  expect((await x.itemRow(steered.id)).status).toBe("uncertain");
});

test("moving the agent ends its live turns on the old device at once", async () => {
  const x = await claimedTurn();
  await f.db
    .update(agentTurns)
    .set({ status: "running", startedAt: new Date() })
    .where(eq(agentTurns.id, x.claimed.turn.id));
  const installationId = crypto.randomUUID();
  await registerDevice(f.db, "alice", { installationId, name: "Desktop", platform: "linux" });
  const owner = await createRepositories(f.db).forOwnerSession({ userId: "alice", installationId });
  const moved = await owner.agents.setHomeDevice(x.agent.agentId);
  expect(moved.hints).toContainEqual({
    audience: ["user", "alice"],
    domain: "agent-work",
    workOrganizationId: f.orgA,
  });
  expect(await x.turnRow(x.claimed.turn.id)).toMatchObject({
    status: "interrupted",
    interruption: "moved",
    leaseDeviceId: x.agent.device.id,
  });
  expect((await recoveryItems(x.claimed.turn.id)).map((item) => item.body)).toEqual([
    interruptionNote("moved"),
  ]);
  const [agent] = await f.db.select().from(userAgents).where(eq(userAgents.id, x.agent.agentId));
  expect(await x.claim()).toEqual([]);
  expect(
    await x.claim({}, undefined, { ...x.identity, installationId, deviceId: agent!.homeDeviceId! }),
  ).toHaveLength(1);
});

test("an expired lease after a move ends even within the grace period", async () => {
  const x = await claimedTurn();
  const desktop = await registerDevice(f.db, "alice", {
    installationId: crypto.randomUUID(),
    name: "Desktop",
    platform: "linux",
  });
  await f.db
    .update(userAgents)
    .set({ homeDeviceId: desktop.id })
    .where(eq(userAgents.id, x.agent.agentId));
  expect(await x.run((tx) => sweepExpiredLeases(tx, new Date(Date.now() + leaseMs + 60_000)))).toBe(
    1,
  );
  expect((await x.turnRow(x.claimed.turn.id)).status).toBe("cancelled");
});

test("an idle lease sweep is one read, and an expired lease is still ended", async () => {
  const x = await claimedTurn();
  const idle = await measureDatabaseWork(() => sweepAgentLeases(f.db));
  expect(idle.result.result).toBe(0);
  expect(idle.statements).toBe(1);
  const gone = new Date(Date.now() + leaseMs + leaseGraceMs + 60_000);
  expect((await sweepAgentLeases(f.db, gone)).result).toBe(1);
  expect((await x.turnRow(x.claimed.turn.id)).status).not.toBe("assigned");
});

async function idlePairedHost() {
  const x = await hostFixture(f);
  const devices = createDevicePlatformRepository(f.db);
  const { result } = await devices.localPair(x.identity.userId, {
    installationId: x.identity.installationId,
    name: "Desktop",
    platform: "win32",
    deviceKind: "desktop_bundled",
    protocolVersion: 1,
    runtimeVersion: "1.0.0",
    capabilities: { harnesses: ["claude"], interfacePreview: false, filesystemBrowse: true },
    publicKeyThumbprint: "a".repeat(43),
    organizationIds: [f.orgA],
  });
  return { ...x, devices, runtimeEpoch: result.runtimeEpoch };
}

test("an idle managed heartbeat skips writes for 30 seconds and never moves presence backward", async () => {
  const { identity, runtimeEpoch } = await idlePairedHost();
  const { userId, installationId, deviceId } = identity;
  await f.db.transaction(async (tx) => {
    const device = eq(desktopDevices.id, deviceId);
    const presence = { lastSeenAt: desktopDevices.lastSeenAt, version: sql<string>`ctid::text` };
    for (const seconds of [29, -5, 31]) {
      const [before] = await tx
        .update(desktopDevices)
        .set({ lastSeenAt: sql`now() - make_interval(secs => ${seconds})` })
        .where(device)
        .returning(presence);
      await heartbeatDevice(tx, userId, installationId, new Date(), runtimeEpoch);
      const [after] = await tx.select(presence).from(desktopDevices).where(device);
      if (seconds <= 30) expect(after).toEqual(before);
      else expect(after!.lastSeenAt.getTime()).toBeGreaterThan(before!.lastSeenAt.getTime());
    }
  });
});

async function pairedHost() {
  const x = await idlePairedHost();
  const { host } = await createRepositories(f.db).forDeviceSession({
    ...x.identity,
    runtimeEpoch: x.runtimeEpoch,
  });
  await x.alice.sendMessage(x.dm.id, "Summarize the week");
  const [claimed] = (await host.claim({}, soon())).result;
  return { ...x, host, turnId: claimed!.turn.id };
}

test("a host resolved before grant removal cannot reclaim work released by cleanup", async () => {
  const x = await pairedHost();
  await x.devices.replaceOrganizations(x.identity.userId, x.identity.deviceId, []);
  expect((await x.turnRow(x.turnId)).leaseDeviceId).toBeNull();
  expect(await rejection(x.host.claim({}, soon()))).toBeInstanceOf(AccessDeniedError);
  expect((await x.items()).map(({ status, turnId }) => [status, turnId])).toEqual([
    ["pending", null],
  ]);
});

for (const path of ["heartbeat", "capabilities"]) {
  test(`${path} cannot renew a live lease after its workspace grant disappears`, async () => {
    const x = await pairedHost();
    const { deviceId, userId, installationId } = x.identity;
    const expiry = (await x.turnRow(x.turnId)).leaseExpiresAt!;
    await f.db
      .delete(deviceOrganizationGrants)
      .where(eq(deviceOrganizationGrants.deviceId, deviceId));
    const now = new Date(expiry.getTime() + 1);
    if (path === "heartbeat") await heartbeatDevice(f.db, userId, installationId, now);
    else await renewLeases(f.db, deviceId, now);
    expect((await x.turnRow(x.turnId)).leaseExpiresAt).toEqual(expiry);
  });
}

test("a heartbeat renews the leases of the device's live turns", async () => {
  const x = await claimedTurn();
  await f.db
    .update(agentTurns)
    .set({ leaseExpiresAt: new Date(Date.now() - 1_000) })
    .where(eq(agentTurns.id, x.claimed.turn.id));
  const measured = await measureDatabaseWork(() =>
    createRepositories(f.db)
      .forOwnerDevices(x.agent.identity)
      .touch(x.agent.identity.installationId),
  );
  const { leaseExpiresAt } = await x.turnRow(x.claimed.turn.id);
  expect(leaseExpiresAt!.getTime()).toBeGreaterThan(Date.now() + leaseMs - 10_000);
  // One guarded statement plus BEGIN and COMMIT.
  expect(measured.statements).toBeLessThanOrEqual(3);
});

test("an unknown installation cannot refresh the owner's live turns", async () => {
  const x = await claimedTurn();
  const id = x.claimed.turn.id;
  const expiry = (await x.turnRow(id)).leaseExpiresAt;
  const devices = createRepositories(f.db).forOwnerDevices(x.agent.identity);
  expect(await rejection(devices.touch(crypto.randomUUID()))).toBeInstanceOf(AccessDeniedError);
  expect((await x.turnRow(id)).leaseExpiresAt).toEqual(expiry);
});

test("a heartbeat cannot revive a lease after the grace period", async () => {
  const x = await claimedTurn();
  const id = x.claimed.turn.id;
  const expiry = (await x.turnRow(id)).leaseExpiresAt!;
  const now = new Date(expiry.getTime() + leaseGraceMs);
  await heartbeatDevice(f.db, x.identity.userId, x.identity.installationId, now);
  expect((await x.turnRow(id)).leaseExpiresAt).toEqual(expiry);
  expect(await x.run((tx) => sweepExpiredLeases(tx, now))).toBe(1);
});

test("a heartbeat from the previous home cannot extend a lease during grace", async () => {
  const x = await claimedTurn();
  const id = x.claimed.turn.id;
  const expiry = (await x.turnRow(id)).leaseExpiresAt!;
  await f.db
    .update(userAgents)
    .set({ homeDeviceId: null })
    .where(eq(userAgents.id, x.agent.agentId));
  const now = new Date(expiry.getTime() + 1);
  await heartbeatDevice(f.db, x.identity.userId, x.identity.installationId, now);
  expect((await x.turnRow(id)).leaseExpiresAt).toEqual(expiry);
});

test("a desktop coming online or going offline hints its owner once", async () => {
  const x = await claimedTurn();
  const ownerHint: RealtimeHint = {
    audience: realtimeKeys.user("alice"),
    domain: "agent-work",
    scope: "devices",
  };
  const touch = () =>
    createRepositories(f.db)
      .forOwnerDevices(x.agent.identity)
      .touch(x.agent.identity.installationId);
  await f.db
    .update(desktopDevices)
    .set({ lastSeenAt: new Date(Date.now() - 5 * 60_000) })
    .where(eq(desktopDevices.id, x.agent.device.id));
  expect((await touch()).hints).toContainEqual(ownerHint);
  expect((await touch()).hints).toEqual([]);

  const seen = new Date(Date.now() - 100_000);
  await f.db
    .update(desktopDevices)
    .set({ lastSeenAt: seen })
    .where(eq(desktopDevices.id, x.agent.device.id));
  const now = new Date();
  const swept = await sweepOfflineDevices(f.db, new Date(now.getTime() - 60_000), now);
  expect(swept.hints).toEqual([ownerHint]);
  const next = await sweepOfflineDevices(f.db, now, new Date(now.getTime() + 60_000));
  expect(next.hints).toEqual([]);
});

test("a heartbeat of an owner whose email is no longer verified renews nothing", async () => {
  const x = await claimedTurn();
  const expired = new Date(Date.now() - 1_000);
  await f.db
    .update(agentTurns)
    .set({ leaseExpiresAt: expired })
    .where(eq(agentTurns.id, x.claimed.turn.id));
  await f.db.update(user).set({ emailVerified: false }).where(eq(user.id, "alice"));
  const touch = createRepositories(f.db)
    .forOwnerDevices(x.agent.identity)
    .touch(x.agent.identity.installationId);
  expect(await rejection(touch)).toBeInstanceOf(AccessDeniedError);
  expect((await x.turnRow(x.claimed.turn.id)).leaseExpiresAt).toEqual(expired);
});

test("the next sweep is due when a lease counts as expired or a desktop leaves its online window", async () => {
  const x = await claimedTurn();
  const later = new Date(Date.now() + 60 * 60_000);
  const leaseEnd = new Date(Date.now() + 2 * 60 * 60_000);
  await f.db
    .update(agentTurns)
    .set({ leaseExpiresAt: leaseEnd })
    .where(eq(agentTurns.id, x.claimed.turn.id));
  const lease = new Date(leaseEnd.getTime() + leaseGraceMs);
  expect(await nextAgentSweepAt(f.db, later)).toEqual({ lease, devices: null, next: lease });
  const seen = new Date(Date.now() - 30_000);
  await f.db.update(desktopDevices).set({ lastSeenAt: seen });
  const devices = new Date(seen.getTime() + 90_000);
  expect(await nextAgentSweepAt(f.db, new Date())).toEqual({ lease, devices, next: devices });
  expect(await nextAgentSweepAt(f.db, devices)).toEqual({ lease, devices: null, next: lease });
});
