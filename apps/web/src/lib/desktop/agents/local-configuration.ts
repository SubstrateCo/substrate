import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import { harnessBridge } from "../bridges";
import { getDeviceControllers } from "./device-controllers";
import type { LocalConfigurationController } from "@/lib/desktop/agents/local-configuration-controller";

export function desktopLocalConfiguration(
  harness: HarnessKind,
  agentId: string | undefined,
): LocalConfigurationController | undefined {
  const remote = agentId ? getDeviceControllers()?.local(harness, agentId) : undefined;
  if (remote) return remote.controller;
  const bridge = harnessBridge();
  if (!bridge || !agentId) return undefined;
  return {
    async scan() {
      await bridge.synchronize();
      const { skills, mcpServers, workspace } = await bridge.scanConfiguration({
        harness,
        agentId,
      });
      return { skills, mcpServers, workspace };
    },
    saveSkill: (skill) => bridge.saveSkill({ ...skill, harness, agentId }),
    deleteSkill: (id) => bridge.deleteSkill({ id, harness, agentId }),
    chooseWorkspace: () => bridge.chooseWorkspace({ agentId }),
    clearWorkspace: () => bridge.clearWorkspace({ agentId }),
    async resetDefaults() {
      await bridge.synchronize();
      await bridge.resetDefaults({ harness, agentId });
    },
  };
}
