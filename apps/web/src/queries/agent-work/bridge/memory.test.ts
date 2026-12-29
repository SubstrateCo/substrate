import { queryKeys } from "../../keys";
import { expectInvalidates, testQueryClient } from "../../test-support";
import { invalidateMemory, memoryOptions } from "./memory";
import {
  clearDeviceSession,
  requireDevice,
  setDeviceIdentity,
  syncDeviceHomes,
  syncManagedDevices,
} from "@/api/device/runtime";
import { deviceA, deviceB, managedDevice } from "@/api/device/test-support";
import { expect, test } from "bun:test";

test("a pending memory query keeps device A's cache isolated when the agent moves to B", async () => {
  const client = testQueryClient();
  setDeviceIdentity("user", "org");
  try {
    syncManagedDevices("user", [managedDevice(), managedDevice({ deviceId: deviceB })]);
    requireDevice("org", deviceA).connection.client.memoryRead = async () => [];
    requireDevice("org", deviceB).connection.client.memoryRead = async () => [
      {
        id: "82555c6f-889f-46f1-aef7-e8e318b28914",
        scope: { kind: "notes" },
        text: "Private note on B",
        expiresAt: null,
        originTurnId: null,
        originConversationId: null,
        originThreadId: null,
        originPrivate: true,
        sources: [],
        createdAt: 1,
        updatedAt: 1,
      },
    ];
    syncDeviceHomes("user", new Map([["agent", deviceA]]));
    const options = memoryOptions("user", "org", "agent");
    syncDeviceHomes("user", new Map([["agent", deviceB]]));

    await client.query(options);
    expect(client.getQueryData(queryKeys.agentWorkMemory("user", "org", "agent", deviceA))).toEqual(
      [],
    );
  } finally {
    clearDeviceSession();
  }
});

test("a memory edit refreshes that agent's memory only", () =>
  expectInvalidates(
    (client) => invalidateMemory(client, "user", "org", "agent"),
    [queryKeys.agentWorkMemory("user", "org", "agent")],
    [
      queryKeys.agentWorkMemory("user", "org", "other"),
      queryKeys.agentWorkHomed("user", "org"),
      queryKeys.agentWorkMemory("user", "other", "agent"),
    ],
  ));
