import type { ManagedGatewayRequest as HostRequest } from "@substrate/contracts/agent-tools/gateway";
import type {
  CreateManagedConnection,
  ManagedConnection,
  ManagedGatewayRequest,
} from "@substrate/contracts/mcp-connections";

import { claimOne, host, registerDevice, deviceHeaders } from "../test-support/agent-work";
import { appOrigin } from "../test-support/environment";
import { expect, type APIRequestContext } from "@playwright/test";

export const managementPath = "/api/v1/mcp-connections";
export const headers = { origin: appOrigin };

export async function connections(request: APIRequestContext) {
  const response = await request.get(managementPath);
  expect(response.ok(), await response.text()).toBe(true);
  // SAFETY: The successful management endpoint returns the shared ManagedConnection view.
  return (await response.json()).data as {
    connections: ManagedConnection[];
    canPublish: boolean;
    oauthRedirectUri: string;
  };
}

export async function createConnection(
  request: APIRequestContext,
  input: Partial<CreateManagedConnection> = {},
) {
  const name = `Managed ${crypto.randomUUID()}`;
  const data = {
    name,
    tier: "personal",
    endpoint: "https://mcp.example.com/mcp",
    auth: "bearer",
    secret: `credential-${crypto.randomUUID()}`,
    tools: ["read_record"],
    ...input,
  };
  const response = await request.post(managementPath, { headers, data });
  expect(response.ok(), await response.text()).toBe(true);
  const connection = (await connections(request)).connections.find((row) => row.name === data.name);
  expect(connection, "Created connection is listed without a credential").toBeDefined();
  return connection!;
}

export async function mutation(
  request: APIRequestContext,
  connectionId: string,
  action: string,
  data: Partial<{ agentId: string; enabled: boolean; secret: string }> = {},
) {
  return request.post(`${managementPath}/${connectionId}/${action}`, { headers, data });
}

export async function agent(request: APIRequestContext, installationId: string, enabled = true) {
  await registerDevice(request, installationId);
  const response = await request.post("/api/v1/agents/actors/save", {
    headers: { ...headers, "x-substrate-installation": installationId },
    data: {
      name: `Gateway ${crypto.randomUUID()}`,
      instructions: "Read the approved record.",
      harness: "opencode",
      enabled,
    },
  });
  expect(response.ok(), await response.text()).toBe(true);
  // SAFETY: A successful agent save returns its persisted string ID.
  return (await response.json()).data.id as string;
}

export async function runningTurn(
  request: APIRequestContext,
  organizationId: string,
  body = "Read it.",
) {
  const installationId = crypto.randomUUID();
  const agentId = await agent(request, installationId);
  const turnHeaders = { ...headers, "x-substrate-installation": installationId };
  const conversation = await request.post("/api/v1/messaging/conversations", {
    headers: turnHeaders,
    data: { organizationId, kind: "agent_dm", agentIds: [agentId] },
  });
  expect(conversation.ok(), await conversation.text()).toBe(true);
  const conversationId: string = (await conversation.json()).data.id;
  const sent = await request.post("/api/v1/messaging/messages", {
    headers: turnHeaders,
    data: { organizationId, conversationId, body },
  });
  expect(sent.ok(), await sent.text()).toBe(true);
  const home = host(request, organizationId, installationId);
  const claimed = await claimOne(home);
  const started = await home(`host/turns/${claimed.turn.id}/start`, {
    attempt: claimed.turn.attempt,
  });
  expect(started.ok(), await started.text()).toBe(true);
  const context = {
    organizationId,
    turnId: claimed.turn.id,
    attempt: claimed.turn.attempt,
    agentId,
    installationId,
  };
  return { context, home, conversationId };
}

export function dispatch(
  request: APIRequestContext,
  context: {
    organizationId: string;
    turnId: string;
    attempt: number;
    agentId: string;
    installationId: string;
  },
  operation: HostRequest["operation"],
  input: Partial<ManagedGatewayRequest> & {
    endpoint?: string;
    headers?: { authorization: string };
  } = {},
) {
  return request.post(`/api/v1/mcp-gateway/${operation}`, {
    headers: { ...headers, ...deviceHeaders(request, context.installationId) },
    data: { ...context, requestId: crypto.randomUUID(), ...input },
  });
}
