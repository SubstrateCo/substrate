import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import { getDeviceControllers } from "./device-controllers";
import type { LocalConfigurationController } from "@/lib/desktop/agents/local-configuration-controller";

export function desktopLocalConfiguration(
  harness: HarnessKind,
  agentId: string | undefined,
): LocalConfigurationController | undefined {
  const remote = agentId ? getDeviceControllers()?.local(harness, agentId) : undefined;
  return remote?.controller;
}
