import type {
  ManagedGatewayPort,
  ManagedGatewayRequest,
} from "@substrate/contracts/agent-tools/gateway";
import type {
  LocalToolProxy,
  LocalToolRequest,
  WorkspaceApiRequest,
  WorkspaceApiResult,
  WorkspaceApiProxy,
} from "@substrate/contracts/agent-tools/mcp";
import type { ToolCallResult } from "@substrate/contracts/harness-runtime";
import type { McpCredentialRequest, McpCredentials } from "@substrate/contracts/harness-runtime";
import { mcpCredentialsSchema } from "@substrate/contracts/harness-runtime";

import { workspaceRequestTimeoutMs } from "../mcp/request-limits.ts";

const localToolTimeoutMs = 30_000;
/** A token refresh can take a few round trips to the authorization server. */
const credentialTimeoutMs = 60_000;

type OutboundResponse<K extends string, R> = Record<K, number> &
  ({ result: R; error?: undefined } | { error: string });

export type WorkspaceApiResponse = OutboundResponse<"apiResponse", WorkspaceApiResult>;
export type LocalToolResponse = OutboundResponse<"localResponse", WorkspaceApiResult>;
export type CredentialResponse = OutboundResponse<"credentialResponse", McpCredentials>;
export type GatewayResponse = OutboundResponse<"gatewayResponse", ToolCallResult>;

function channelProxy<ResKey extends string, Request, Result = WorkspaceApiResult>(
  resKey: ResKey,
  post: (id: number, request: Request) => void,
  timeoutMs: number,
) {
  let nextID = 0;
  const pending = new Map<
    number,
    {
      resolve: (value: Result) => void;
      reject: (error: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  const request = (value: Request) =>
    new Promise<Result>((resolve, reject) => {
      const id = ++nextID;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error("Request timed out."));
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      post(id, value);
    });
  return {
    request,
    receive: (data: OutboundResponse<ResKey, Result>) => {
      const entry = pending.get(data[resKey]);
      if (!entry) return;
      pending.delete(data[resKey]);
      clearTimeout(entry.timer);
      if (data.error !== undefined || !data.result) entry.reject(new Error(data.error));
      else entry.resolve(data.result);
    },
    dispose: () => {
      for (const entry of pending.values()) {
        clearTimeout(entry.timer);
        entry.reject(new Error("Harness shutdown."));
      }
      pending.clear();
    },
  };
}

export function createWorkspaceProxy(
  postMessage: (message: { id: number; api: WorkspaceApiRequest }) => void,
) {
  const proxy = channelProxy<"apiResponse", WorkspaceApiRequest>(
    "apiResponse",
    (id, api) => postMessage({ id, api }),
    workspaceRequestTimeoutMs,
  );
  const request: WorkspaceApiProxy = proxy.request;
  return { ...proxy, request };
}

export function createGatewayProxy(
  postMessage: (message: { id: number; gateway: ManagedGatewayRequest }) => void,
) {
  const proxy = channelProxy<"gatewayResponse", ManagedGatewayRequest, ToolCallResult>(
    "gatewayResponse",
    (id, gateway) => postMessage({ id, gateway }),
    workspaceRequestTimeoutMs,
  );
  const request: ManagedGatewayPort = proxy.request;
  return { ...proxy, request };
}

export function createLocalToolProxy(
  postMessage: (message: { id: number; local: LocalToolRequest }) => void,
) {
  const proxy = channelProxy<"localResponse", LocalToolRequest>(
    "localResponse",
    (id, local) => postMessage({ id, local }),
    localToolTimeoutMs,
  );
  const request: LocalToolProxy = proxy.request;
  return { ...proxy, request };
}

/** Asks main for a connection's credentials from the vault. */
export function createCredentialProxy(
  postMessage: (message: { id: number; credential: McpCredentialRequest }) => void,
) {
  const proxy = channelProxy<"credentialResponse", McpCredentialRequest, McpCredentials>(
    "credentialResponse",
    (id, credential) => postMessage({ id, credential }),
    credentialTimeoutMs,
  );
  return {
    ...proxy,
    request: async (request: McpCredentialRequest) =>
      mcpCredentialsSchema.parse(await proxy.request(request)),
  };
}
