import type { LocalPairDeviceInput } from "@substrate/contracts/device-api";

import { createDevicePlatformRepository } from "../../device-platform";
import { AccessDeniedError } from "../../errors";
import { hostFixture } from "../../testing/agent-work/host";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { userAgents } from "../actors/user-agents.schema";
import { findDevice, registerDevice } from "./repository";
import { desktopDevices } from "./schema";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const input = (): LocalPairDeviceInput => ({
  installationId: crypto.randomUUID(),
  name: "Upgraded desktop",
  platform: "linux",
  deviceKind: "desktop_bundled",
  protocolVersion: 1,
  runtimeVersion: "1.0.0",
  capabilities: { harnesses: ["claude"], interfacePreview: false, filesystemBrowse: true },
  publicKeyThumbprint: "a".repeat(43),
  organizationIds: [f.orgA],
});

test("local legacy upgrade preserves the device identity and preferences across retries", async () => {
  const x = await hostFixture(f);
  const repo = createDevicePlatformRepository(f.db);
  const preferences = {
    customName: "Studio desktop",
    backgroundPaused: true,
    oneTaskAtATime: true,
    automaticFullAt: new Date("2026-12-01T12:00:00Z"),
  };
  await f.db
    .update(desktopDevices)
    .set(preferences)
    .where(eq(desktopDevices.id, x.agent.device.id));
  const request = { ...input(), adoptAgentsFromDeviceId: x.agent.device.id };
  const { result: first } = await repo.localPair("alice", request);
  expect(first.deviceId).toBe(x.agent.device.id);
  expect((await repo.list("alice")).map((device) => device.deviceId)).toEqual([x.agent.device.id]);
  expect(await repo.owned("alice", first.deviceId)).toMatchObject({
    ...preferences,
    installationId: request.installationId,
    createdAt: x.agent.device.createdAt,
  });
  expect(await findDevice(f.db, "alice", x.identity.installationId)).toBeNull();
  expect((await repo.authenticate(first.deviceAccessToken)).installationId).toBe(
    request.installationId,
  );
  const [agent] = await f.db.select().from(userAgents).where(eq(userAgents.id, x.agent.agentId));
  expect(agent!.homeDeviceId).toBe(x.agent.device.id);

  const { result: retry } = await repo.localPair("alice", request);
  expect(retry.deviceId).toBe(first.deviceId);
  expect(retry.runtimeEpoch).toBeGreaterThan(first.runtimeEpoch);
  expect(await rejection(repo.authenticate(first.deviceAccessToken))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect((await repo.authenticate(retry.deviceAccessToken)).id).toBe(x.agent.device.id);
  expect(
    await rejection(repo.localPair("alice", { ...request, publicKeyThumbprint: "b".repeat(43) })),
  ).toBeInstanceOf(AccessDeniedError);
  expect((await repo.authenticate(retry.deviceAccessToken)).id).toBe(x.agent.device.id);
  expect(await repo.owned("alice", retry.deviceId)).toMatchObject(preferences);
  expect((await repo.list("alice")).map((device) => device.deviceId)).toEqual([x.agent.device.id]);
});

for (const target of ["legacy", "paired", "revoked"] as const) {
  test(`local legacy upgrade rejects an occupied ${target} target without merging devices`, async () => {
    const x = await hostFixture(f);
    const repo = createDevicePlatformRepository(f.db);
    const request = input();
    const existing = await registerDevice(f.db, "alice", request);
    const credential = target === "paired" ? (await repo.localPair("alice", request)).result : null;
    if (target === "revoked") await repo.revoke("alice", existing.id);
    const before = await repo.owned("alice", existing.id);

    expect(
      await rejection(
        repo.localPair("alice", { ...request, adoptAgentsFromDeviceId: x.agent.device.id }),
      ),
    ).toBeInstanceOf(AccessDeniedError);
    expect(await repo.owned("alice", existing.id)).toEqual(before);
    expect(await repo.owned("alice", x.agent.device.id)).toEqual(x.agent.device);
    const [agent] = await f.db.select().from(userAgents).where(eq(userAgents.id, x.agent.agentId));
    expect(agent!.homeDeviceId).toBe(x.agent.device.id);
    if (credential)
      expect((await repo.authenticate(credential.deviceAccessToken)).id).toBe(existing.id);
  });
}

for (const source of ["paired", "revoked", "standalone"] as const) {
  test(`local adoption leaves an existing ${source} source identity unchanged`, async () => {
    const x = await hostFixture(f);
    const repo = createDevicePlatformRepository(f.db);
    if (source === "paired")
      await repo.localPair("alice", { ...input(), installationId: x.identity.installationId });
    if (source === "revoked") await repo.revoke("alice", x.agent.device.id);
    if (source === "standalone")
      await f.db
        .update(desktopDevices)
        .set({ deviceKind: "standalone_daemon" })
        .where(eq(desktopDevices.id, x.agent.device.id));
    const before = await repo.owned("alice", x.agent.device.id);
    const { result } = await repo.localPair("alice", {
      ...input(),
      adoptAgentsFromDeviceId: x.agent.device.id,
    });
    expect(result.deviceId).not.toBe(x.agent.device.id);
    expect(await repo.owned("alice", x.agent.device.id)).toEqual(before);
    const [agent] = await f.db.select().from(userAgents).where(eq(userAgents.id, x.agent.agentId));
    expect(agent!.homeDeviceId).toBe(result.deviceId);
  });
}

test("pairing approval does not replace a legacy desktop installation", async () => {
  const x = await hostFixture(f);
  const repo = createDevicePlatformRepository(f.db);
  const { organizationIds, ...descriptor } = input();
  const pairing = await repo.createPairing(descriptor);
  await repo.approvePairing("alice", pairing.pairingId, {
    organizationIds,
    adoptAgentsFromDeviceId: x.agent.device.id,
  });
  const credential = await repo.exchangePairing(pairing.pairingId, pairing.deviceCode);
  expect(credential.deviceId).not.toBe(x.agent.device.id);
  expect(await repo.owned("alice", x.agent.device.id)).toEqual(x.agent.device);
});

for (const owner of ["unverified", "other_owner"] as const) {
  test(`local legacy identity replacement rejects an ${owner} profile`, async () => {
    const x = await hostFixture(f);
    const repo = createDevicePlatformRepository(f.db);
    if (owner === "unverified") await f.unverifyEmail("alice");
    expect(
      await rejection(
        repo.localPair(owner === "other_owner" ? "bob" : "alice", {
          ...input(),
          adoptAgentsFromDeviceId: x.agent.device.id,
        }),
      ),
    ).toBeInstanceOf(AccessDeniedError);
    expect(await repo.owned("alice", x.agent.device.id)).toEqual(x.agent.device);
    expect(await repo.list("bob")).toEqual([]);
  });
}

test("local legacy identity replacement rolls back when organization approval fails", async () => {
  const x = await hostFixture(f);
  const repo = createDevicePlatformRepository(f.db);
  expect(
    await rejection(
      repo.localPair("alice", {
        ...input(),
        organizationIds: [f.orgB],
        adoptAgentsFromDeviceId: x.agent.device.id,
      }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await repo.owned("alice", x.agent.device.id)).toEqual(x.agent.device);
  expect((await repo.list("alice")).map((device) => device.deviceId)).toEqual([x.agent.device.id]);
});

test("local legacy upgrade does not change another owner's matching installation", async () => {
  const x = await hostFixture(f);
  const repo = createDevicePlatformRepository(f.db);
  const request = input();
  const other = await registerDevice(f.db, "bob", request);
  const { result } = await repo.localPair("alice", {
    ...request,
    adoptAgentsFromDeviceId: x.agent.device.id,
  });
  expect(result.deviceId).toBe(x.agent.device.id);
  expect(await repo.owned("bob", other.id)).toEqual(other);
});

test("concurrent identical local legacy upgrades retain one device and fence earlier credentials", async () => {
  const x = await hostFixture(f);
  const repo = createDevicePlatformRepository(f.db);
  const request = { ...input(), adoptAgentsFromDeviceId: x.agent.device.id };
  const results = await Promise.all([
    repo.localPair("alice", request),
    repo.localPair("alice", request),
  ]);
  expect(results.map(({ result }) => result.deviceId)).toEqual([
    x.agent.device.id,
    x.agent.device.id,
  ]);
  expect((await repo.list("alice")).map((device) => device.deviceId)).toEqual([x.agent.device.id]);
  const authenticated = await Promise.allSettled(
    results.map(({ result }) => repo.authenticate(result.deviceAccessToken)),
  );
  expect(authenticated.filter((result) => result.status === "fulfilled")).toHaveLength(1);
});

test("concurrent legacy replacements cannot merge two devices into the same installation", async () => {
  const x = await hostFixture(f);
  const repo = createDevicePlatformRepository(f.db);
  const other = await registerDevice(f.db, "alice", {
    installationId: crypto.randomUUID(),
    name: "Other desktop",
    platform: "linux",
  });
  const request = input();
  const sources = [x.agent.device, other];
  const results = await Promise.allSettled(
    sources.map((source) =>
      repo.localPair("alice", { ...request, adoptAgentsFromDeviceId: source.id }),
    ),
  );
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
  expect((await repo.list("alice")).map((device) => device.deviceId).sort()).toEqual(
    sources.map((source) => source.id).sort(),
  );
  for (const [index, source] of sources.entries()) {
    const current = await repo.owned("alice", source.id);
    expect(current.installationId).toBe(
      results[index]!.status === "fulfilled" ? request.installationId : source.installationId,
    );
  }
});
