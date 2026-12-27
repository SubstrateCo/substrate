import { transcriptDeviceRoute } from "./device-routing";
import { deviceA, deviceB, managedDevice } from "@/api/device/test-support";
import { expect, test } from "bun:test";

test("transcripts use their execution device even after the agent moves home", () => {
  const route = transcriptDeviceRoute({
    executionDeviceId: deviceB,
    devices: [
      managedDevice({ deviceId: deviceA }),
      managedDevice({ deviceId: deviceB, customName: "Home server" }),
    ],
    localDeviceId: deviceA,
    legacyBridge: true,
    connectionStatus: "connected",
  });
  expect(route).toMatchObject({
    deviceId: deviceB,
    name: "Home server",
    legacy: false,
    unavailable: undefined,
  });
});

test("an offline execution device names that device and never selects the local desktop", () => {
  const route = transcriptDeviceRoute({
    executionDeviceId: deviceB,
    devices: [managedDevice({ deviceId: deviceB, customName: "Home server", online: false })],
    localDeviceId: deviceA,
    legacyBridge: true,
    connectionStatus: "offline",
  });
  expect(route.deviceId).toBe(deviceB);
  expect(route.legacy).toBe(false);
  expect(route.unavailable).toContain("Home server is offline");
});

test("missing and revoked execution devices explain their availability without local fallback", () => {
  const missing = transcriptDeviceRoute({
    executionDeviceId: deviceB,
    devices: [],
    localDeviceId: deviceA,
    legacyBridge: true,
  });
  expect(missing.legacy).toBe(false);
  expect(missing.unavailable).toContain("cannot be reached");
  const revoked = transcriptDeviceRoute({
    executionDeviceId: deviceB,
    devices: [managedDevice({ deviceId: deviceB, revokedAt: new Date().toISOString() })],
    localDeviceId: deviceA,
    legacyBridge: true,
  });
  expect(revoked.unavailable).toContain("no longer connected");
});

test("historical turns and this desktop's pre-cutover turns keep their existing native transcript path", () => {
  expect(
    transcriptDeviceRoute({ executionDeviceId: undefined, devices: [], legacyBridge: true }).legacy,
  ).toBe(true);
  expect(
    transcriptDeviceRoute({
      executionDeviceId: deviceA,
      localDeviceId: deviceA,
      devices: [managedDevice({ directEndpoints: [] })],
      legacyBridge: true,
    }).legacy,
  ).toBe(true);
});
