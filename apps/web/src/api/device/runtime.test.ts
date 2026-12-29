import type { TurnEventView } from "@substrate/contracts/agent-work";

import { readHomedAgents, readDeviceRuns, readDeviceTranscript } from "./agent-work";
import { remoteLocalConfiguration } from "./controllers";
import {
  clearDeviceSession,
  resolveDevice,
  setDeviceIdentity,
  syncDeviceHomes,
  syncManagedDevices,
  syncLocalDeviceStatus,
} from "./runtime";
import { createDeviceSkillPackages } from "./skills";
import { deviceA, deviceB, installHarnessDeviceFixture, managedDevice } from "./test-support";
import { afterEach, expect, test } from "bun:test";
import { rejects } from "node:assert/strict";

const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
const originalFetch = globalThis.fetch;
afterEach(() => {
  clearDeviceSession();
  globalThis.fetch = originalFetch;
  if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
  else Reflect.deleteProperty(globalThis, "window");
});

function setup() {
  let localReads = 0;
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      substrateAgentWork: {
        homedAgents: async () => {
          localReads++;
          return [];
        },
        turnRuns: async () => {
          localReads++;
          return [];
        },
      },
      substrateHarness: {
        scanConfiguration: async () => {
          localReads++;
          return {};
        },
      },
    },
  });
  setDeviceIdentity("user", "org");
  syncDeviceHomes("user", new Map([["agent", deviceB]]));
  syncManagedDevices("user", [
    managedDevice({ deviceId: deviceA, deviceKind: "desktop_bundled", directEndpoints: [] }),
    managedDevice({
      deviceId: deviceB,
      customName: "Home server",
      directEndpoints: [{ kind: "public", url: "https://home.example" }],
      online: false,
    }),
  ]);
  return () => localReads;
}

test("a relay-only remote device is immediately reachable in web and Electron", () => {
  setup();
  syncManagedDevices("user", [
    managedDevice({ deviceId: deviceB, directEndpoints: [], relayConnected: true, online: false }),
  ]);
  const selected = resolveDevice("org", deviceB);
  expect(selected.kind).toBe("device");
  if (selected.kind !== "device") throw new Error("Relay device unavailable");
  expect(selected.connection.target.routes).toEqual([
    { kind: "relay", endpoint: `http://localhost/api/v1/devices/${deviceB}/relay` },
  ]);
});

test("remote network failures never fall back to this Electron desktop, including agent configuration", async () => {
  const localReads = setup();
  const requested: string[] = [];
  globalThis.fetch = Object.assign(
    async (input: RequestInfo | URL) => {
      requested.push(input instanceof Request ? input.url : String(input));
      throw new TypeError("Device offline");
    },
    { preconnect: originalFetch.preconnect },
  );
  expect(resolveDevice("org", deviceB).kind).toBe("device");
  await rejects(readHomedAgents("org", deviceB), { code: "offline" });
  await rejects(readDeviceRuns("org", "turn", "agent", deviceB), { code: "offline" });
  const remote = remoteLocalConfiguration("codex", "agent");
  expect(remote?.controller).toBeDefined();
  await rejects(remote!.controller!.scan(), { code: "offline" });
  expect(localReads()).toBe(0);
  expect(requested.every((url) => url.startsWith("https://home.example/"))).toBe(true);
});

test("the local shell connects through DeviceClient with the loopback bootstrap credential", () => {
  setup();
  syncLocalDeviceStatus("user", {
    mode: "bundled_local",
    state: "running",
    ownership: "bundled",
    deviceId: deviceA,
    endpoint: "http://127.0.0.1:43121",
    bootstrapToken: "bootstrap-token".repeat(3),
    backgroundPersistence: false,
    legacyInstallationId: null,
    error: null,
  });
  const target = resolveDevice("org", deviceA);
  expect(target.kind).toBe("device");
  if (target.kind !== "device") throw new Error("Local DeviceClient unavailable.");
  expect(target.connection.target).toMatchObject({
    endpoint: "http://127.0.0.1:43121",
    bootstrapToken: "bootstrap-token".repeat(3),
  });
});

test("unknown, ungranted, revoked, and remote loopback-only targets cannot use local data", async () => {
  const localReads = setup();
  for (const remote of [
    managedDevice({ deviceId: deviceB, directEndpoints: [] }),
    managedDevice({ deviceId: deviceB, organizationIds: ["other"] }),
    managedDevice({ deviceId: deviceB, revokedAt: new Date().toISOString() }),
    managedDevice({
      deviceId: deviceB,
      directEndpoints: [{ kind: "loopback", url: "http://127.0.0.1:1234" }],
    }),
  ]) {
    syncManagedDevices("user", [remote]);
    expect(resolveDevice("org", deviceB).kind).toBe("unavailable");
    await rejects(async () => readHomedAgents("org", deviceB));
  }
  expect(resolveDevice("org", crypto.randomUUID()).kind).toBe("unavailable");
  expect(localReads()).toBe(0);
});

test("removing the last workspace grant closes the active session at the same runtime epoch", async () => {
  setup();
  const client = installHarnessDeviceFixture({});
  const target = resolveDevice("org", deviceA);
  if (target.kind !== "device") throw new Error("Expected local device.");
  client.descriptor = async () => ({ ...target.device, runtimeVersion: "test", ready: true });
  client.redeem = async () => ({
    token: "active-session",
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  });
  globalThis.fetch = Object.assign(async () => Response.json([]), {
    preconnect: originalFetch.preconnect,
  });
  await client.homedAgents({ organizationId: "org" });
  expect(target.connection.activeSession).toBeDefined();

  syncManagedDevices("user", [{ ...target.device, organizationIds: [] }]);

  expect(target.connection.isClosed).toBe(true);
  expect(target.connection.activeSession).toBeUndefined();
  await rejects(client.homedAgents({ organizationId: "org" }));
});

test("sign-out clears device selection and a new account cannot reuse the previous home's connection", () => {
  setup();
  expect(resolveDevice("org", deviceB).kind).toBe("device");
  clearDeviceSession();
  setDeviceIdentity("someone-else", "org");
  expect(resolveDevice("org", deviceB).kind).toBe("unavailable");
});

test("a revoked local device cannot keep reading through the legacy bridge", async () => {
  const localReads = setup();
  syncManagedDevices("user", [
    managedDevice({ deviceId: deviceA, directEndpoints: [], revokedAt: new Date().toISOString() }),
  ]);
  expect(resolveDevice("org", deviceA).kind).toBe("unavailable");
  await rejects(async () => readHomedAgents("org", deviceA), { code: "revoked" });
  expect(localReads()).toBe(0);
});

test("remote transcript refresh budget: one cursor read, zero old event copies when idle", async () => {
  setup();
  const selected = resolveDevice("org", deviceB);
  if (selected.kind !== "device") throw new Error("Expected remote device.");
  const cursors: Array<string | undefined> = [];
  selected.connection.client.transcripts = async ({ cursor }) => {
    cursors.push(cursor);
    return { entries: [], nextCursor: null };
  };
  const cached: TurnEventView[] = Array.from({ length: 1000 }, (_, index) => ({
    turnId: "turn",
    seq: index + 1,
    attempt: 1,
    itemId: null,
    createdAt: new Date().toISOString(),
    kind: "activity",
    data: { text: "Completed step" },
  }));
  const result = await readDeviceTranscript(
    "org",
    "turn",
    "agent",
    deviceB,
    new AbortController().signal,
    cached,
  );
  expect(result).toBe(cached);
  expect(cursors).toEqual(["1000"]);
});

test("skill catalog reads and update settings follow the agent's remote home instead of the local bridge", async () => {
  const localReads = setup();
  const selected = resolveDevice("org", deviceB);
  if (selected.kind !== "device") throw new Error("Expected remote device.");
  const calls: string[] = [];
  selected.connection.client.harnessSkillPackages = async ({ organizationId, agentId }) => {
    calls.push(`${organizationId}:${agentId}`);
    return {
      skills: [],
      updates: { frequency: "manual", lastAttemptAt: null, lastSuccessAt: null, error: null },
    };
  };
  selected.connection.client.harnessSkillUpdateFrequency = async ({ frequency }) => {
    calls.push(frequency);
    return {};
  };
  const controller = createDeviceSkillPackages("agent", "codex", true);
  expect(controller).toBeDefined();
  await controller!.scan();
  await controller!.frequency("weekly");
  expect(calls).toEqual(["org:agent", "weekly"]);
  expect(localReads()).toBe(0);
});
