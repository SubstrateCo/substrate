import type {
  McpConnectionInput,
  McpConnectionTest,
  McpConnectionView,
  McpSecretValues,
} from "@substrate/contracts/harness-runtime";
import type { HarnessAPI } from "@substrate/contracts/harness/ipc";

import { harnessBridge, withHarnessSession } from "../bridges";
import { getDeviceControllers } from "./device-controllers";

type WithOptionalId<T> = T extends { id: string } ? Omit<T, "id"> & { id?: string } : never;
/** A connection to save. A new connection has no ID; main derives one from its name. */
export type McpConnectionSaveInput = WithOptionalId<McpConnectionInput>;

export interface McpConnectionSave {
  discoverAuth?: boolean;
  connection: McpConnectionSaveInput;
  /** Changed secret values only. A missing name keeps the stored value. */
  secrets?: McpSecretValues;
  /** Also give the connection to this agent. */
  agentId?: string;
}

export interface McpConnectionsController {
  readonly deviceId?: string;
  list(): Promise<McpConnectionView[]>;
  save(input: McpConnectionSave): ReturnType<HarnessAPI["mcp"]["save"]>;
  delete(id: string): Promise<void>;
  setAgent(input: { agentId: string; connectionId: string; enabled: boolean }): Promise<void>;
  test(id: string): Promise<McpConnectionTest>;
  /** Opens the provider's sign-in page in the browser. Resolves when sign-in finishes. */
  signIn(id: string): Promise<void>;
  cancelSignIn(id: string): Promise<void>;
  signOut(id: string): Promise<void>;
  /** The catalog's logos as data URIs, by catalog ID. */
  catalogLogos(): Promise<Record<string, string>>;
  favicon(id: string, revision: number): Promise<string | null>;
}

/** The desktop's MCP connections for one organization. Only the home desktop has them. */
export function desktopMcpConnections(
  organizationId: string,
  agentId?: string,
): McpConnectionsController | undefined {
  const remote = getDeviceControllers()?.mcp(organizationId, agentId);
  if (remote) return remote.controller;
  if (!organizationId || !harnessBridge()) return undefined;
  const call = <T>(fn: (mcp: HarnessAPI["mcp"]) => Promise<T>) =>
    withHarnessSession(organizationId, (bridge) => fn(bridge.mcp));
  return {
    list: () => call((mcp) => mcp.list({})),
    save: (input) => call((mcp) => mcp.save(input)),
    delete: (id) => call((mcp) => mcp.delete({ id })),
    setAgent: (input) => call((mcp) => mcp.setAgent(input)),
    test: (id) => call((mcp) => mcp.test({ id })),
    signIn: (id) => call((mcp) => mcp.signIn({ id })),
    cancelSignIn: (id) => call((mcp) => mcp.cancelSignIn({ id })),
    signOut: (id) => call((mcp) => mcp.signOut({ id })),
    catalogLogos: () => call((mcp) => mcp.catalogLogos({})),
    favicon: (id, revision) => call((mcp) => mcp.favicon({ id, revision })),
  };
}
