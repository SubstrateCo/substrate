import type { CreatePairingInput, LocalPairDeviceInput } from "@substrate/contracts/device-api";

import { createDevicePlatformRepository } from "../../device-platform";
import { AccessDeniedError } from "../../errors";
import { claimTurns } from "../../features/agent-work/host/claims/claim";
import { startTurn } from "../../features/agent-work/host/lifecycle/lifecycle";
import { agentTurns } from "../../features/agent-work/turns/turns.schema";
import { hostFixture, soon } from "../../testing/agent-work/host";
import { setupDatabase } from "../../testing/database/database";
import { queryWrites, recordQueries } from "../../testing/queries";
import { rejection } from "../../testing/rejection";
import { userAgents } from "../actors/user-agents.schema";
import { member } from "../organizations/schema";
import { requireDevice } from "../session/device";
import { devicePairingRequests } from "./pairing.schema";
import { deviceOnline, registerDevice } from "./repository";
import { desktopDevices } from "./schema";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const repository = () => createDevicePlatformRepository(f.db);
const descriptor = (): CreatePairingInput => ({
  installationId: crypto.randomUUID(),
  name: "Daemon",
  platform: "linux",
  deviceKind: "standalone_daemon",
  protocolVersion: 1,
  runtimeVersion: "1.0.0",
  capabilities: { harnesses: ["claude"], interfacePreview: false, filesystemBrowse: true },
  publicKeyThumbprint: "a".repeat(43),
});
const local = (): LocalPairDeviceInput => ({
  ...descriptor(),
  deviceKind: "desktop_bundled",
  organizationIds: [f.orgA],
});

test("pairing approval checks membership and consumption is atomic and single use", async () => {
  const repo = repository();
  const pairing = await repo.createPairing(descriptor());
  expect(
    await rejection(repo.exchangePairing(pairing.pairingId, pairing.deviceCode)),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(repo.approvePairing("alice", pairing.pairingId, { organizationIds: [f.orgB] })),
  ).toBeInstanceOf(AccessDeniedError);
  await repo.approvePairing("alice", pairing.pairingId, { organizationIds: [f.orgA] });
  expect(
    await rejection(repo.approvePairing("bob", pairing.pairingId, { organizationIds: [f.orgA] })),
  ).toBeInstanceOf(AccessDeniedError);
  const attempts = await Promise.allSettled([
    repo.exchangePairing(pairing.pairingId, pairing.deviceCode),
    repo.exchangePairing(pairing.pairingId, pairing.deviceCode),
  ]);
  expect(attempts.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  const issued = attempts.find((result) => result.status === "fulfilled");
  if (issued?.status !== "fulfilled") throw new Error("Expected issued device credentials.");
  expect(issued.value.userId).toBe("alice");
  expect(
    (await repo.list("alice")).find((device) => device.deviceId === issued.value.deviceId)?.userId,
  ).toBe("alice");
  expect(
    await rejection(repo.exchangePairing(pairing.pairingId, pairing.deviceCode)),
  ).toBeInstanceOf(AccessDeniedError);
  const expired = await repo.createPairing(descriptor());
  await f.db
    .update(devicePairingRequests)
    .set({ expiresAt: new Date(Date.now() - 1) })
    .where(eq(devicePairingRequests.id, expired.pairingId));
  expect(
    await rejection(repo.approvePairing("alice", expired.pairingId, { organizationIds: [f.orgA] })),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(repo.exchangePairing(expired.pairingId, expired.deviceCode)),
  ).toBeInstanceOf(AccessDeniedError);
});

test("rejected and expired pairings cannot exchange or approve", async () => {
  const repo = repository();
  const pairing = await repo.createPairing(descriptor());
  await repo.rejectPairing("alice", pairing.pairingId);
  expect(
    await rejection(repo.approvePairing("alice", pairing.pairingId, { organizationIds: [f.orgA] })),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(repo.exchangePairing(pairing.pairingId, pairing.deviceCode)),
  ).toBeInstanceOf(AccessDeniedError);
});

test("refresh rotation invalidates the old access token and replay revokes the entire family", async () => {
  const repo = repository();
  const { result: first } = await repo.localPair("alice", local());
  expect((await repo.authenticate(first.deviceAccessToken)).id).toBe(first.deviceId);
  const second = await repo.refresh(first.deviceRefreshToken);
  expect(await rejection(repo.authenticate(first.deviceAccessToken))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect((await repo.authenticate(second.deviceAccessToken)).id).toBe(first.deviceId);
  expect(await rejection(repo.refresh(first.deviceRefreshToken))).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(repo.authenticate(second.deviceAccessToken))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await rejection(repo.refresh(second.deviceRefreshToken))).toBeInstanceOf(
    AccessDeniedError,
  );
});

test("device principals require explicit organization grants and a current runtime epoch", async () => {
  const repo = repository();
  const input = local();
  const { result: token } = await repo.localPair("alice", input);
  await f.db
    .insert(member)
    .values({ id: crypto.randomUUID(), organizationId: f.orgB, userId: "alice" });
  const principal = {
    userId: "alice",
    organizationId: f.orgA,
    installationId: input.installationId,
    deviceId: token.deviceId,
    runtimeEpoch: token.runtimeEpoch,
  };
  expect((await requireDevice(f.db, principal)).id).toBe(token.deviceId);
  expect(await rejection(requireDevice(f.db, { ...principal, userId: "bob" }))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(
    await rejection(requireDevice(f.db, { ...principal, organizationId: f.orgB })),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(requireDevice(f.db, { ...principal, runtimeEpoch: token.runtimeEpoch + 1 })),
  ).toBeInstanceOf(AccessDeniedError);
  await repo.replaceOrganizations("alice", token.deviceId, [f.orgB]);
  expect(await repo.organizations(token.deviceId)).toEqual([f.orgB]);
  expect(await rejection(requireDevice(f.db, principal))).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(repo.revoke("bob", token.deviceId))).toBeInstanceOf(AccessDeniedError);
  await repo.revoke("alice", token.deviceId);
  const [offline] = await f.db
    .select({ online: deviceOnline })
    .from(desktopDevices)
    .where(eq(desktopDevices.id, token.deviceId));
  expect(offline!.online).toBe(false);
  expect(await rejection(repo.authenticate(token.deviceAccessToken))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await rejection(repo.refresh(token.deviceRefreshToken))).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(
      requireDevice(f.db, {
        userId: "alice",
        organizationId: f.orgA,
        installationId: input.installationId,
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
});

test("concurrent refresh reuse and ancestor replay fence every descendant", async () => {
  const repo = repository();
  const { result: first } = await repo.localPair("alice", local());
  const attempts = await Promise.allSettled([
    repo.refresh(first.deviceRefreshToken),
    repo.refresh(first.deviceRefreshToken),
  ]);
  const successes = attempts.flatMap((attempt) =>
    attempt.status === "fulfilled" ? [attempt.value] : [],
  );
  expect(successes).toHaveLength(1);
  expect(await rejection(repo.authenticate(successes[0]!.deviceAccessToken))).toBeInstanceOf(
    AccessDeniedError,
  );
  const { result: root } = await repo.localPair("alice", local());
  const child = await repo.refresh(root.deviceRefreshToken);
  const [replay, descendant] = await Promise.allSettled([
    repo.refresh(root.deviceRefreshToken),
    repo.refresh(child.deviceRefreshToken),
  ]);
  expect(replay.status).toBe("rejected");
  if (descendant.status === "fulfilled")
    expect(await rejection(repo.authenticate(descendant.value.deviceAccessToken))).toBeInstanceOf(
      AccessDeniedError,
    );
});

test("revocation ends live leased turns and preserves their execution device", async () => {
  const x = await hostFixture(f);
  await x.alice.sendMessage(x.dm.id, "Research this");
  const [claimed] = await x.claim();
  expect(claimed).toBeDefined();
  await x.run((tx) =>
    startTurn(tx, x.identity, claimed!.turn.id, { attempt: 1, droppedItemIds: [] }),
  );
  await repository().revoke("alice", x.agent.device.id);
  const [turn] = await f.db.select().from(agentTurns).where(eq(agentTurns.id, claimed!.turn.id));
  expect(["assigned", "running", "waiting", "stopping"]).not.toContain(turn!.status);
  expect(turn!.leaseDeviceId).toBe(x.agent.device.id);
});

for (const kind of ["standalone_daemon", "multiple", "desktop_bundled"] as const) {
  test(`homeless adoption requires a sole bundled desktop: ${kind}`, async () => {
    const x = await hostFixture(f);
    await f.db
      .update(userAgents)
      .set({ homeDeviceId: null })
      .where(eq(userAgents.id, x.agent.agentId));
    if (kind === "standalone_daemon")
      await f.db
        .update(desktopDevices)
        .set({ deviceKind: kind })
        .where(eq(desktopDevices.id, x.agent.device.id));
    if (kind === "multiple")
      await f.db.insert(desktopDevices).values({
        userId: "alice",
        installationId: crypto.randomUUID(),
        name: "Other",
        platform: "linux",
      });
    await x.alice.sendMessage(x.dm.id, "Adopt this work");
    const turns = await x.claim();
    const [agent] = await f.db.select().from(userAgents).where(eq(userAgents.id, x.agent.agentId));
    expect(agent!.homeDeviceId).toBe(kind === "desktop_bundled" ? x.agent.device.id : null);
    expect(turns.length).toBe(kind === "desktop_bundled" ? 1 : 0);
  });
}

test("silent local pairing may adopt only the owner's agents from the specified device", async () => {
  const x = await hostFixture(f);
  const { result } = await repository().localPair("alice", {
    ...local(),
    adoptAgentsFromDeviceId: x.agent.device.id,
  });
  const [agent] = await f.db.select().from(userAgents).where(eq(userAgents.id, x.agent.agentId));
  expect(agent!.homeDeviceId).toBe(result.deviceId);
  expect(
    await rejection(
      repository().localPair("bob", { ...local(), adoptAgentsFromDeviceId: result.deviceId }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
});

test("customName overrides display name, survives re-registration, and clears cleanly", async () => {
  const repo = repository();
  const input = local();
  const { result: paired } = await repo.localPair("alice", input);
  const { result: renamed } = await repo.rename("alice", paired.deviceId, "Office Mac Mini");
  expect(renamed.name).toBe("Office Mac Mini");
  expect(renamed.reportedName).toBe(input.name);
  expect(renamed.customName).toBe("Office Mac Mini");

  // Subsequent legacy device re-registration updates reported name without clobbering customName.
  await registerDevice(f.db, "alice", {
    installationId: input.installationId,
    name: "New Hostname",
    platform: "darwin",
  });
  const afterRegister = (await repo.list("alice")).find((d) => d.deviceId === paired.deviceId)!;
  expect(afterRegister.name).toBe("Office Mac Mini");
  expect(afterRegister.reportedName).toBe("New Hostname");
  expect(afterRegister.customName).toBe("Office Mac Mini");

  // Clearing customName falls back to reportedName.
  const { result: cleared } = await repo.rename("alice", paired.deviceId, null);
  expect(cleared.name).toBe("New Hostname");
  expect(cleared.customName).toBeNull();

  // Outsiders and revoked devices cannot rename.
  expect(await rejection(repo.rename("bob", paired.deviceId, "Stolen"))).toBeInstanceOf(
    AccessDeniedError,
  );
  await repo.revoke("alice", paired.deviceId);
  expect(await rejection(repo.rename("alice", paired.deviceId, "After Revoke"))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(
    await rejection(
      registerDevice(f.db, "alice", {
        installationId: input.installationId,
        name: "Revived",
        platform: "darwin",
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
});

test("re-pairing rejects the superseded approved exchange and keeps the new one valid", async () => {
  const repo = repository();
  const input = descriptor();
  const first = await repo.createPairing(input);
  await repo.approvePairing("alice", first.pairingId, { organizationIds: [f.orgA] });
  const next = await repo.createPairing(input);
  const approval = await repo.approvePairing("alice", next.pairingId, {
    organizationIds: [f.orgA],
  });

  expect(await rejection(repo.exchangePairing(first.pairingId, first.deviceCode))).toBeInstanceOf(
    AccessDeniedError,
  );
  const current = await repo.exchangePairing(next.pairingId, next.deviceCode);
  expect((await repo.authenticate(current.deviceAccessToken)).id).toBe(approval.result.deviceId);
});

test("standalone re-pairing revokes every prior credential family on approval", async () => {
  const repo = repository();
  const input = descriptor();
  const first = await repo.createPairing(input);
  await repo.approvePairing("alice", first.pairingId, { organizationIds: [f.orgA] });
  const old = await repo.exchangePairing(first.pairingId, first.deviceCode);
  const next = await repo.createPairing(input);
  await repo.approvePairing("alice", next.pairingId, { organizationIds: [f.orgA] });
  expect(await rejection(repo.authenticate(old.deviceAccessToken))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await rejection(repo.refresh(old.deviceRefreshToken))).toBeInstanceOf(AccessDeniedError);
  const current = await repo.exchangePairing(next.pairingId, next.deviceCode);
  expect((await repo.authenticate(current.deviceAccessToken)).id).toBe(old.deviceId);
});

test("grant no-ops preserve epochs and removed organizations alone end live leases", async () => {
  const x = await hostFixture(f);
  const repo = repository();
  await f.db
    .insert(member)
    .values({ id: crypto.randomUUID(), organizationId: f.orgB, userId: "alice" });
  await repo.replaceOrganizations("alice", x.agent.device.id, [f.orgA, f.orgB]);
  await x.alice.sendMessage(x.dm.id, "Keep this running");
  const [claimed] = await x.claim();
  expect(claimed).toBeDefined();
  const before = await repo.owned("alice", x.agent.device.id);
  await repo.replaceOrganizations("alice", x.agent.device.id, [f.orgB, f.orgA]);
  expect((await repo.owned("alice", x.agent.device.id)).runtimeEpoch).toBe(before.runtimeEpoch);
  await repo.replaceOrganizations("alice", x.agent.device.id, [f.orgA]);
  const [retained] = await f.db
    .select()
    .from(agentTurns)
    .where(eq(agentTurns.id, claimed!.turn.id));
  expect(retained!.status).toBe("assigned");
  expect(retained!.leaseExpiresAt?.toISOString() ?? null).toBe(claimed!.turn.leaseExpiresAt);
  await repo.replaceOrganizations("alice", x.agent.device.id, []);
  const [removed] = await f.db.select().from(agentTurns).where(eq(agentTurns.id, claimed!.turn.id));
  expect(["assigned", "running", "waiting", "stopping"]).not.toContain(removed!.status);
});

test("concurrent grant replacement ends leases claimed under an intervening grant", async () => {
  const x = await hostFixture(f);
  const deviceId = x.agent.device.id;
  await f.db
    .insert(member)
    .values({ id: crypto.randomUUID(), organizationId: f.orgB, userId: "alice" });
  await repository().replaceOrganizations("alice", deviceId, [f.orgB]);
  await x.alice.sendMessage(x.dm.id, "Claim this when access returns");

  const writing = Promise.withResolvers<void>();
  const { db } = recordQueries((query) => {
    if (queryWrites(query).length) writing.resolve();
  });
  const { turnId, replacement } = await f.db.transaction(async (tx) => {
    await createDevicePlatformRepository(tx).replaceOrganizations("alice", deviceId, [f.orgA]);
    const [claimed] = await claimTurns(tx, x.identity, {}, soon());
    expect(claimed).toBeDefined();
    const competitor = createDevicePlatformRepository(db);
    const replacement = competitor.replaceOrganizations("alice", deviceId, []);
    await Promise.race([writing.promise, replacement]);
    return { turnId: claimed!.turn.id, replacement };
  });
  await replacement;

  expect(await repository().organizations(deviceId)).toEqual([]);
  expect(["assigned", "running", "waiting", "stopping"]).not.toContain(
    (await x.turnRow(turnId)).status,
  );
});
