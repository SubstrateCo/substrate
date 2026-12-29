import { createDevicePlatformRepository } from "@substrate/database/trusted";

import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { DeviceRelayHub } from "./relay/hub";
import { createDeviceService } from "./service";
import { expect, test } from "bun:test";

const f = setupDatabase();
function fixture() {
  const relayHub = new DeviceRelayHub();
  const service = createDeviceService({
    db: f.db,
    relayHub,
    publish: async (committed) => committed.result,
    rateLimiter: { consume: async () => ({ allowed: true, retryAfterSeconds: 0 }) },
    deviceGrantSecret: "test-secret".repeat(8),
  });
  const input = {
    installationId: crypto.randomUUID(),
    name: "Device",
    platform: "linux",
    deviceKind: "desktop_bundled" as const,
    protocolVersion: 1 as const,
    runtimeVersion: "test",
    publicKeyThumbprint: "a".repeat(43),
    capabilities: { harnesses: [], interfacePreview: false, filesystemBrowse: true },
    organizationIds: [f.orgA],
  };
  return { relayHub, service, input };
}

test("refresh replay revocation immediately disconnects the device tunnel", async () => {
  const { service, relayHub, input } = fixture();
  try {
    const paired = await service.localPair("alice", input);
    if (!paired.success) throw new Error("Pairing failed");
    const refreshed = await service.refresh(paired.data.deviceRefreshToken, null);
    expect(refreshed.success).toBe(true);
    relayHub.open(paired.data.deviceId, paired.data.runtimeEpoch, relayHub.generation, {
      send: () => {},
      close: () => {},
    });
    expect(relayHub.connected(paired.data.deviceId)).toBe(true);
    expect((await service.refresh(paired.data.deviceRefreshToken, null)).success).toBe(false);
    expect(relayHub.connected(paired.data.deviceId)).toBe(false);
  } finally {
    relayHub.shutdown();
  }
});

test("local re-pair and standalone approval invalidate active tunnels and old handshakes", async () => {
  const { service, relayHub, input } = fixture();
  const repo = createDevicePlatformRepository(f.db);
  try {
    const { result: paired } = await repo.localPair("alice", input);
    for (const operation of ["local", "approve"] as const) {
      const generation = relayHub.generation;
      relayHub.open(paired.deviceId, paired.runtimeEpoch, generation, {
        send: () => {},
        close: () => {},
      });
      if (operation === "local")
        expect((await service.localPair("alice", input)).success).toBe(true);
      else {
        const pairing = await repo.createPairing(input);
        expect(
          (await service.approve("alice", pairing.pairingId, { organizationIds: [f.orgA] }))
            .success,
        ).toBe(true);
      }
      expect(relayHub.connected(paired.deviceId)).toBe(false);
      expect(
        relayHub.open(paired.deviceId, paired.runtimeEpoch, generation, {
          send: () => {},
          close: () => {},
        }),
      ).toBeUndefined();
    }
  } finally {
    relayHub.shutdown();
  }
});

test("device bearer reads require a matching runtime epoch", async () => {
  const { service, input } = fixture();
  const paired = await service.localPair("alice", input);
  if (!paired.success) throw new Error("Pairing failed");
  const headers = new Headers({ authorization: `Bearer ${paired.data.deviceAccessToken}` });
  expect((await service.me(headers)).success).toBe(false);
  headers.set("x-substrate-runtime-epoch", String(paired.data.runtimeEpoch + 1));
  expect((await service.me(headers)).success).toBe(false);
  headers.set("x-substrate-runtime-epoch", String(paired.data.runtimeEpoch));
  expect((await service.me(headers)).success).toBe(true);
});
