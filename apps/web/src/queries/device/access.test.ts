import { queryKeys } from "../keys";
import { testQueryClient } from "../test-support";
import { clearChangedDeviceAccess, clearEndedDeviceConnection } from "./access";
import { clearDeviceSession, platformOrigin, setDeviceIdentity } from "@/api/device/runtime";
import { deviceA, deviceB, managedDevice } from "@/api/device/test-support";
import { afterEach, expect, test } from "bun:test";

afterEach(clearDeviceSession);

for (const change of [
  "revoke",
  "grants",
  "epoch",
  "stream-revoked",
  "stream-unauthorized",
] as const) {
  test(`${change} removes every private device cache family while retaining another device and server work`, () => {
    setDeviceIdentity("user", "org");
    const client = testQueryClient();
    const scope = { platformOrigin: platformOrigin(), userId: "user", deviceId: deviceA };
    const privateKeys = [
      queryKeys.agentWorkTurnEvents("user", "org", "turn", deviceA, "agent"),
      queryKeys.agentWorkMemory("user", "org", "agent", deviceA),
      queryKeys.harnessStatus("user", "org", deviceA),
      queryKeys.harnessModels("user", "org", "codex", "agent", deviceA),
      queryKeys.agentWorkUsage("user", "org", 7, deviceA),
      queryKeys.mcpConnections("user", "org", deviceA),
    ];
    const retained = [
      queryKeys.harnessStatus("user", "org", deviceB),
      queryKeys.agentWorkTurn("user", "org", "turn"),
    ];
    for (const key of [...privateKeys, ...retained]) client.setQueryData(key, { private: true });
    if (change === "stream-revoked" || change === "stream-unauthorized") {
      expect(
        clearEndedDeviceConnection(
          client,
          scope,
          change === "stream-revoked" ? "revoked" : "unauthorized",
        ),
      ).toBe(true);
    } else {
      const before = managedDevice({ deviceId: deviceA, organizationIds: ["org"] });
      const next = {
        ...before,
        revokedAt: change === "revoke" ? new Date().toISOString() : null,
        organizationIds: change === "grants" ? [] : ["org"],
        runtimeEpoch: before.runtimeEpoch + (change === "epoch" ? 1 : 0),
      };
      clearChangedDeviceAccess(client, scope, [before], [next]);
    }
    for (const key of privateKeys) expect(client.getQueryData(key)).toBeUndefined();
    for (const key of retained) expect(client.getQueryData(key)).toEqual({ private: true });
  });
}
