import type { HarnessKind, SkillUpdateFrequency } from "@substrate/contracts/harness-runtime";

import { getDeviceRuntime, resolveDevice } from "./runtime";
import { harnessBridge } from "@/lib/desktop/bridges";

export function createDeviceSkillPackages(
  agentId: string,
  harness: HarnessKind,
  available: boolean,
) {
  if (!available) return undefined;
  const organizationId = getDeviceRuntime().organizationId;
  const target = resolveDevice(organizationId, undefined, agentId);
  if (target.kind === "unavailable") return undefined;
  const scope = { organizationId, agentId };
  if (target.kind === "device") {
    const client = target.connection.client;
    return {
      scan: () => client.harnessSkillPackages(scope),
      preview: (source: string) => client.harnessSkillPreview({ ...scope, source }),
      install: async (input: { source: string; name: string }) => {
        await client.harnessSkillInstallPackage({ ...scope, ...input });
      },
      remove: async (name: string) => {
        await client.harnessSkillRemovePackage({ ...scope, name });
      },
      update: async () => {
        await client.harnessSkillUpdatePackages(scope);
      },
      frequency: async (frequency: SkillUpdateFrequency) => {
        await client.harnessSkillUpdateFrequency({ ...scope, frequency });
      },
    };
  }
  const bridge = harnessBridge();
  if (!bridge) return undefined;
  const local = { agentId, harness };
  return {
    scan: () => bridge.scanSkillPackages(local),
    preview: (source: string) => bridge.previewSkillSource({ ...local, source }),
    install: (input: { source: string; name: string }) =>
      bridge.installSkillPackage({ ...local, ...input }),
    remove: (name: string) => bridge.removeSkillPackage({ ...local, name }),
    update: () => bridge.updateSkillPackages({ ...local, scheduled: false }),
    frequency: (frequency: SkillUpdateFrequency) =>
      bridge.setSkillUpdateFrequency({ ...local, frequency }),
  };
}
