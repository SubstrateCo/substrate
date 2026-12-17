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

export type WorkspaceApiResponse = { apiResponse: number } & (
  | { result: WorkspaceApiResult; error?: undefined }
  | { error: string }
);
export type LocalToolResponse = { localResponse: number } & (
  | { result: WorkspaceApiResult; error?: undefined }
  | { error: string }
);
export type CredentialResponse = { credentialResponse: number } & (
  | { result: McpCredentials; error?: undefined }
  | { error: string }
);
export type GatewayResponse = { gatewayResponse: number } & (
  | { result: ToolCallResult; error?: undefined }
  | { error: string }
);

function outbound<Request, Result = WorkspaceApiResult>(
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
    receive: (id: number, data: { result?: Result; error?: string }) => {
      const entry = pending.get(id);
      if (!entry) return;
      pending.delete(id);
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
  const proxy = outbound<WorkspaceApiRequest>(
    (id, api) => postMessage({ id, api }),
    workspaceRequestTimeoutMs,
  );
  const request: WorkspaceApiProxy = proxy.request;
  return {
    request,
    receive: (data: WorkspaceApiResponse) => proxy.receive(data.apiResponse, data),
    dispose: proxy.dispose,
  };
}

export function createGatewayProxy(
  postMessage: (message: { id: number; gateway: ManagedGatewayRequest }) => void,
) {
  const proxy = outbound<ManagedGatewayRequest, ToolCallResult>(
    (id, gateway) => postMessage({ id, gateway }),
    workspaceRequestTimeoutMs,
  );
  const request: ManagedGatewayPort = proxy.request;
  return {
    request,
    receive: (data: GatewayResponse) => proxy.receive(data.gatewayResponse, data),
    dispose: proxy.dispose,
  };
}

export function createLocalToolProxy(
  postMessage: (message: { id: number; local: LocalToolRequest }) => void,
) {
  const proxy = outbound<LocalToolRequest>(
    (id, local) => postMessage({ id, local }),
    localToolTimeoutMs,
  );
  const request: LocalToolProxy = proxy.request;
  return {
    request,
    receive: (data: LocalToolResponse) => proxy.receive(data.localResponse, data),
    dispose: proxy.dispose,
  };
}

/** Asks main for a connection's credentials from the vault. */
export function createCredentialProxy(
  postMessage: (message: { id: number; credential: McpCredentialRequest }) => void,
) {
  const proxy = outbound<McpCredentialRequest, McpCredentials>(
    (id, credential) => postMessage({ id, credential }),
    credentialTimeoutMs,
  );
  return {
    request: async (request: McpCredentialRequest) =>
      mcpCredentialsSchema.parse(await proxy.request(request)),
    receive: (data: CredentialResponse) => proxy.receive(data.credentialResponse, data),
    dispose: proxy.dispose,
  };
}
