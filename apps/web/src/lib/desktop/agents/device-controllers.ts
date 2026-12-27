import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import type { LocalConfigurationController } from "./local-configuration-controller";
import type { McpConnectionsController } from "./mcp-connections";

/** The API layer injects browser clients; native bridge helpers never import network code. */
interface DeviceControllers {
  local(
    harness: HarnessKind,
    agentId: string,
  ): { controller?: LocalConfigurationController } | undefined;
  mcp(
    organizationId: string,
    agentId?: string,
  ): { controller?: McpConnectionsController } | undefined;
}
let controllers: DeviceControllers | undefined;
export const getDeviceControllers = () => controllers;
export function setDeviceControllers(value: DeviceControllers) {
  controllers = value;
}
