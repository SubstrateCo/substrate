import { transcriptDeviceRoute } from "./device-routing";
import { deviceA, deviceB, managedDevice } from "@/api/device/test-support";
import { expect, test } from "bun:test";

test("a live relay makes a remote execution device available before its heartbeat arrives", () => {
  expect(
    transcriptDeviceRoute({
      executionDeviceId: deviceB,
      devices: [
        managedDevice({
          deviceId: deviceB,
          online: false,
          relayConnected: true,
          directEndpoints: [],
        }),
      ],
    }).unavailable,
  ).toBeUndefined();
});

test("transcripts use their execution device even after the agent moves home", () => {
  const route = transcriptDeviceRoute({
    executionDeviceId: deviceB,
    devices: [
      managedDevice({ deviceId: deviceA }),
      managedDevice({ deviceId: deviceB, customName: "Home server" }),
    ],
    connectionStatus: "connected",
  });
  expect(route).toMatchObject({
    deviceId: deviceB,
    name: "Home server",
    unavailable: undefined,
  });
});

test("an offline execution device names that device and never selects the local desktop", () => {
  const route = transcriptDeviceRoute({
    executionDeviceId: deviceB,
    devices: [managedDevice({ deviceId: deviceB, customName: "Home server", online: false })],
    connectionStatus: "offline",
  });
  expect(route.deviceId).toBe(deviceB);
  expect(route.unavailable).toContain("Home server is offline");
});

test("missing and revoked execution devices explain their availability without local fallback", () => {
  const missing = transcriptDeviceRoute({
    executionDeviceId: deviceB,
    devices: [],
  });
  expect(missing.unavailable).toContain("cannot be reached");
  const revoked = transcriptDeviceRoute({
    executionDeviceId: deviceB,
    devices: [managedDevice({ deviceId: deviceB, revokedAt: new Date().toISOString() })],
  });
  expect(revoked.unavailable).toContain("no longer connected");
});

test("historical turns without an execution device explain that the transcript is unavailable", () => {
  expect(
    transcriptDeviceRoute({ executionDeviceId: undefined, devices: [] }).unavailable,
  ).toContain("cannot be reached");
});
