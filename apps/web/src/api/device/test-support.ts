import type { ManagedDeviceView } from "@substrate/contracts/device-api";
import type { HarnessKind } from "@substrate/contracts/harness-runtime";
import type { HarnessAPI } from "@substrate/contracts/harness/ipc";

import "./controllers";
import {
  clearDeviceSession,
  resolveDevice,
  setDeviceIdentity,
  syncDeviceHomes,
  syncLocalDeviceStatus,
  syncManagedDevices,
} from "./runtime";

export function installDeviceClientFixture(userId = "user") {
  clearDeviceSession();
  setDeviceIdentity(userId, "org");
  syncManagedDevices(userId, [managedDevice({ userId })]);
  syncDeviceHomes(userId, new Map([["agent", deviceA]]));
  syncLocalDeviceStatus(userId, {
    mode: "bundled_local",
    state: "running",
    ownership: "bundled",
    deviceId: deviceA,
    endpoint: "http://127.0.0.1:43121",
    bootstrapToken: "x".repeat(43),
    backgroundPersistence: false,
    legacyInstallationId: null,
    error: null,
  });
  if (!("window" in globalThis))
    Object.defineProperty(globalThis, "window", { configurable: true, value: {} });
  Object.defineProperty(window, "substrateLocalDevice", {
    configurable: true,
    value: {
      pickLocalFolder: async () => null,
      openExternal: async () => {},
    },
  });
  const target = resolveDevice("org", deviceA);
  if (target.kind !== "device") throw new Error("Test device is unavailable.");
  return target.connection.client;
}

export function installHarnessDeviceFixture<Fixture>(
  value: Fixture,
  kind: HarnessKind = "codex",
  userId = "user",
) {
  // SAFETY: each test provides the subset of harness operations exercised by its component.
  const harness = value as HarnessAPI;
  const client = installDeviceClientFixture(userId);
  client.harnessStatus = async ({ refresh }) => {
    const result = await harness.status(refresh ? { refresh: true } : undefined);
    if (result.organizationId && result.organizationId !== "org")
      throw new Error("Workspace changed.");
    return result.harnesses ?? [];
  };
  client.harnessModels = ({ organizationId: _organizationId, ...input }) =>
    harness.listModels(input);
  client.harnessQuota = ({ organizationId: _organizationId, ...input }) => harness.readQuota(input);
  client.harnessInstall = ({ organizationId: _organizationId, ...input }) =>
    harness.installHarness(input);
  client.harnessInstallRead = ({ organizationId: _organizationId, ...input }) =>
    harness.readInstall(input);
  client.harnessInstallCancel = async ({ organizationId: _organizationId, ...input }) => {
    await harness.cancelInstall(input);
    return {};
  };
  client.harnessSignIn = ({ organizationId: _organizationId, ...input }) => harness.signIn(input);
  client.harnessSignInRead = ({ organizationId: _organizationId, ...input }) =>
    harness.readSignIn(input);
  client.harnessSignInInput = async ({ organizationId: _organizationId, ...input }) => {
    await harness.sendSignInInput(input);
    return {};
  };
  client.harnessSignInCancel = async ({ organizationId: _organizationId, ...input }) => {
    await harness.cancelSignIn(input);
    return {};
  };
  client.harnessSignOut = async ({ organizationId: _organizationId, ...input }) => {
    await harness.signOut(input);
    return {};
  };
  client.harnessConfig = ({ agentId }) => harness.scanConfiguration({ agentId, harness: kind });
  client.harnessSkillPackages = ({ agentId }) =>
    harness.scanSkillPackages({ agentId, harness: kind });
  client.harnessResetDefaults = async ({ agentId }) => {
    await harness.resetDefaults({ agentId, harness: kind });
    return {};
  };
  client.harnessSkillInstallPackage = async ({ organizationId: _organizationId, ...input }) => {
    await harness.installSkillPackage({ ...input, harness: kind });
    return {};
  };
  client.harnessSkillSave = async ({ agentId, skill }) => {
    await harness.saveSkill({ ...skill, agentId, harness: kind });
    return {};
  };
  client.mcpList = () => harness.mcp.list({});
  client.mcpCatalogLogos = () => harness.mcp.catalogLogos({});
  client.mcpFavicon = ({ organizationId: _organizationId, ...input }) => harness.mcp.favicon(input);
  client.mcpSave = ({ organizationId: _organizationId, ...input }) => harness.mcp.save(input);
  client.mcpSetAgent = async ({ organizationId: _organizationId, ...input }) => {
    await harness.mcp.setAgent(input);
    return {};
  };
  return client;
}

export function clearHarnessDeviceFixture() {
  clearDeviceSession();
  if ("window" in globalThis) Reflect.deleteProperty(window, "substrateLocalDevice");
}

export const deviceA = "f4ba97b5-2179-47af-a77a-311d44628412";
export const deviceB = "d5a28541-4b97-4c13-ae36-96d325e67d8f";

export function managedDevice(fields: Partial<ManagedDeviceView> = {}): ManagedDeviceView {
  return {
    deviceId: deviceA,
    userId: "user",
    name: "Office computer",
    customName: "Office computer",
    reportedName: "office-host",
    protocolVersion: 1,
    runtimeVersion: "test",
    runtimeEpoch: 1,
    platform: "linux",
    deviceKind: "standalone_daemon",
    capabilities: { harnesses: ["codex"], filesystemBrowse: true, interfacePreview: false },
    online: true,
    revokedAt: null,
    organizationIds: ["org"],
    directEndpoints: [{ kind: "public", url: "https://office.example" }],
    endpointsObservedAt: null,
    ...fields,
  };
}
