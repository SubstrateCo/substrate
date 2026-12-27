import { queryKeys, userKeyOrganization } from "../keys";
import { privateQueries } from "../realtime/access/private-access";
import { testQueryClient } from "../test-support";
import { matchesDeviceQuery } from "./keys";
import {
  clearDeviceSession,
  deviceKeyScope,
  platformOrigin,
  setDeviceIdentity,
  syncDeviceHomes,
  syncManagedDevices,
} from "@/api/device/runtime";
import { deviceA, deviceB, managedDevice } from "@/api/device/test-support";
import { afterEach, expect, test } from "bun:test";

afterEach(clearDeviceSession);

test("device-backed keys isolate the platform, account, workspace, and device", () => {
  setDeviceIdentity("user", "org");
  syncManagedDevices("user", [managedDevice(), managedDevice({ deviceId: deviceB })]);
  const a = queryKeys.harnessStatus("user", "org", deviceA);
  const scope = { platformOrigin: platformOrigin(), userId: "user", deviceId: deviceA };
  expect(matchesDeviceQuery(a, scope, "org")).toBe(true);
  expect(
    matchesDeviceQuery(a, { ...scope, platformOrigin: "https://another-platform.example" }, "org"),
  ).toBe(false);
  expect(matchesDeviceQuery(a, { ...scope, userId: "other-user" }, "org")).toBe(false);
  expect(matchesDeviceQuery(a, scope, "another-org")).toBe(false);
  expect(matchesDeviceQuery(a, { ...scope, deviceId: deviceB }, "org")).toBe(false);
  expect(a).not.toEqual(queryKeys.harnessStatus("user", "org", deviceB));
  expect(a).not.toEqual(queryKeys.harnessStatus("user", "other-org", deviceA));
  expect(a).not.toEqual(queryKeys.harnessStatus("other-user", "org", deviceA));
});

test("device A's SSE invalidation leaves device B, other workspaces, and platform work untouched", async () => {
  setDeviceIdentity("user", "org");
  const client = testQueryClient();
  const a = queryKeys.agentWorkTurnEvents("user", "org", "turn", deviceA, "agent");
  const b = queryKeys.agentWorkTurnEvents("user", "org", "turn", deviceB, "agent");
  const otherOrg = queryKeys.harnessStatus("user", "another-org", deviceA);
  const platformWork = queryKeys.agentWorkTurn("user", "org", "turn");
  for (const key of [a, b, otherOrg, platformWork]) client.setQueryData(key, []);
  const scope = { platformOrigin: platformOrigin(), userId: "user", deviceId: deviceA };
  await client.invalidateQueries({
    predicate: ({ queryKey }) => matchesDeviceQuery(queryKey, scope, "org"),
  });
  expect(client.getQueryState(a)?.isInvalidated).toBe(true);
  for (const key of [b, otherOrg, platformWork])
    expect(client.getQueryState(key)?.isInvalidated).toBe(false);
});

test("memory and local configuration use the agent's home device, and access removal recognizes every scoped family", () => {
  setDeviceIdentity("user", "org");
  syncDeviceHomes("user", new Map([["agent", deviceB]]), deviceA);
  const scope = { platformOrigin: platformOrigin(), userId: "user", deviceId: deviceB };
  const keys = [
    queryKeys.agentWorkMemory("user", "org", "agent"),
    queryKeys.localAgentConfiguration("user", "org", "agent", "codex"),
    queryKeys.harnessModels("user", "org", "codex", "agent"),
    queryKeys.skillSource("user", "org", "agent", "source"),
    ["workspace-directories", ...deviceKeyScope("user", "org", deviceB), "/home"],
  ];
  for (const queryKey of keys) {
    expect(matchesDeviceQuery(queryKey, scope, "org")).toBe(true);
    expect(userKeyOrganization(queryKey, "user")).toBe("org");
    expect(privateQueries("org", "user")({ queryKey })).toBe(true);
    expect(privateQueries("another-org", "user")({ queryKey })).toBe(false);
  }
});
