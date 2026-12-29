import type { CreatePairingInput } from "@substrate/contracts/device-api";

import { createDevicePlatformRepository } from "../../device-platform";
import { AccessDeniedError } from "../../errors";
import { startTurn } from "../../features/agent-work/host/lifecycle/lifecycle";
import { agentIdentity } from "../../testing/agent-work/agents";
import { hostFixture } from "../../testing/agent-work/host";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { userAgents } from "../actors/user-agents.schema";
import { member } from "../organizations/schema";
import { registerDevice } from "./repository";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const descriptor = (): CreatePairingInput => ({
  installationId: crypto.randomUUID(),
  name: "Replacement",
  platform: "linux",
  deviceKind: "desktop_bundled",
  protocolVersion: 1,
  runtimeVersion: "1.0.0",
  capabilities: { harnesses: ["claude"], interfacePreview: false, filesystemBrowse: true },
  publicKeyThumbprint: "a".repeat(43),
});

test("verified legacy replacement adopts homeless work only for the owner's granted organizations", async () => {
  const x = await hostFixture(f);
  await f.db
    .update(userAgents)
    .set({ homeDeviceId: null })
    .where(eq(userAgents.id, x.agent.agentId));
  await f.db
    .insert(member)
    .values({ id: crypto.randomUUID(), organizationId: f.orgB, userId: "alice" });
  const otherOrganization = await agentIdentity(f, {
    organizationId: f.orgB,
    name: "Other organization",
  });
  const otherOwner = await agentIdentity(f, { userId: "bob", name: "Other owner" });
  const deleted = await agentIdentity(f, { name: "Deleted" });
  await f.db
    .update(userAgents)
    .set({ deletedAt: new Date() })
    .where(eq(userAgents.id, deleted.agentId));
  await x.alice.sendMessage(x.dm.id, "Continue after upgrading");

  const input = descriptor();
  const { result } = await createDevicePlatformRepository(f.db).localPair("alice", {
    ...input,
    deviceKind: "desktop_bundled",
    organizationIds: [f.orgA],
    adoptAgentsFromDeviceId: x.agent.device.id,
  });
  const turns = await x.claim({}, undefined, {
    userId: "alice",
    organizationId: f.orgA,
    installationId: input.installationId,
    deviceId: result.deviceId,
    runtimeEpoch: result.runtimeEpoch,
  });
  expect(turns.map((turn) => turn.turn.userAgentId)).toEqual([x.agent.agentId]);
  const agents = await f.db.select().from(userAgents);
  expect(agents.find((agent) => agent.id === x.agent.agentId)?.homeDeviceId).toBe(result.deviceId);
  for (const agent of [otherOrganization, otherOwner, deleted])
    expect(agents.find((row) => row.id === agent.agentId)?.homeDeviceId).toBeNull();
});

for (const boundary of [
  "another_device",
  "paired_source",
  "standalone_target",
  "no_source",
] as const) {
  test(`legacy replacement does not implicitly adopt homeless agents: ${boundary}`, async () => {
    const x = await hostFixture(f);
    const repo = createDevicePlatformRepository(f.db);
    await f.db
      .update(userAgents)
      .set({ homeDeviceId: null })
      .where(eq(userAgents.id, x.agent.agentId));
    if (boundary === "another_device")
      await registerDevice(f.db, "alice", {
        installationId: crypto.randomUUID(),
        name: "Other desktop",
        platform: "linux",
      });
    if (boundary === "paired_source")
      await repo.localPair("alice", {
        ...descriptor(),
        deviceKind: "desktop_bundled",
        installationId: x.identity.installationId,
        organizationIds: [f.orgA],
      });
    const pairing = await repo.createPairing({
      ...descriptor(),
      deviceKind: boundary === "standalone_target" ? "standalone_daemon" : "desktop_bundled",
    });
    await repo.approvePairing("alice", pairing.pairingId, {
      organizationIds: [f.orgA],
      adoptAgentsFromDeviceId: boundary === "no_source" ? undefined : x.agent.device.id,
    });
    const [agent] = await f.db.select().from(userAgents).where(eq(userAgents.id, x.agent.agentId));
    expect(agent!.homeDeviceId).toBeNull();
  });
}

test("an unverified profile cannot migrate a legacy device or its homeless agents", async () => {
  const x = await hostFixture(f);
  await f.db
    .update(userAgents)
    .set({ homeDeviceId: null })
    .where(eq(userAgents.id, x.agent.agentId));
  await f.unverifyEmail("alice");
  const repo = createDevicePlatformRepository(f.db);
  expect(
    await rejection(
      repo.localPair("alice", {
        ...descriptor(),
        deviceKind: "desktop_bundled",
        organizationIds: [f.orgA],
        adoptAgentsFromDeviceId: x.agent.device.id,
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect((await repo.list("alice")).map((device) => device.deviceId)).toEqual([x.agent.device.id]);
  const [agent] = await f.db.select().from(userAgents).where(eq(userAgents.id, x.agent.agentId));
  expect(agent!.homeDeviceId).toBeNull();
});

for (const mode of ["local", "approval"] as const) {
  test(`${mode} re-pairing ends removed-organization leases but preserves retained work`, async () => {
    const x = await hostFixture(f);
    const repo = createDevicePlatformRepository(f.db);
    await f.db
      .insert(member)
      .values({ id: crypto.randomUUID(), organizationId: f.orgB, userId: "alice" });
    const input = { ...descriptor(), installationId: x.identity.installationId };
    const pair = async (organizationIds: string[]) => {
      if (mode === "local")
        return (
          await repo.localPair("alice", {
            ...input,
            deviceKind: "desktop_bundled",
            organizationIds,
          })
        ).result;
      const pairing = await repo.createPairing({ ...input, deviceKind: "standalone_daemon" });
      await repo.approvePairing("alice", pairing.pairingId, { organizationIds });
      return repo.exchangePairing(pairing.pairingId, pairing.deviceCode);
    };
    await pair([f.orgA, f.orgB]);
    await x.alice.sendMessage(x.dm.id, "Keep retained work running");
    const [claimed] = await x.claim();
    expect(claimed).toBeDefined();
    await x.run((tx) =>
      startTurn(tx, x.identity, claimed!.turn.id, { attempt: 1, droppedItemIds: [] }),
    );
    const running = await x.turnRow(claimed!.turn.id);

    await pair([f.orgA]);
    const retained = await x.turnRow(running.id);
    expect(retained.status).toBe("running");
    expect(retained.leaseExpiresAt).toEqual(running.leaseExpiresAt);

    await pair([f.orgB]);
    const removed = await x.turnRow(running.id);
    expect(removed.status).toBe("interrupted");
    expect(removed.leaseExpiresAt).toEqual(removed.finishedAt);
    expect(removed.leaseDeviceId).toBe(x.agent.device.id);
    await repo.capabilities("alice", x.agent.device.id, {
      protocolVersion: input.protocolVersion,
      runtimeVersion: input.runtimeVersion,
      capabilities: input.capabilities,
      directEndpoints: [],
    });
    const afterHeartbeat = await x.turnRow(running.id);
    expect(afterHeartbeat.status).toBe("interrupted");
    expect(afterHeartbeat.leaseExpiresAt).toEqual(removed.leaseExpiresAt);
  });
}
