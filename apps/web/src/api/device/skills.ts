import type { HarnessKind, SkillUpdateFrequency } from "@substrate/contracts/harness-runtime";

import { getDeviceRuntime, resolveDevice } from "./runtime";

export function createDeviceSkillPackages(
  agentId: string,
  _harness: HarnessKind,
  available: boolean,
) {
  if (!available) return undefined;
  const organizationId = getDeviceRuntime().organizationId;
  const target = resolveDevice(organizationId, undefined, agentId);
  if (target.kind === "unavailable") return undefined;
  const scope = { organizationId, agentId };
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
