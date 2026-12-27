import type { ManagedGatewayRequest } from "@substrate/contracts/agent-tools/gateway";
import type { WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";

import { approvalWaitMs, workspaceRequestTimeoutMs } from "../harness/mcp/request-limits.ts";
import { createGatewayProxy, createWorkspaceProxy } from "./workspace-proxy.ts";
import { afterEach, beforeEach, expect, jest, test } from "bun:test";
import { rejects } from "node:assert/strict";

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

const request: WorkspaceApiRequest = {
  tool: "list_projects",
  organizationId: "org-a",
  agentId: crypto.randomUUID(),
  turn: {
    turnId: crypto.randomUUID(),
    attempt: 1,
  },
  input: {},
};
const decided = { success: true as const, data: { items: [] } };

test("managed requests have a separate worker channel and shutdown rejects pending requests", async () => {
  const posted: { id: number; gateway: ManagedGatewayRequest }[] = [];
  const proxy = createGatewayProxy((message) => posted.push(message));
  const gateway: ManagedGatewayRequest = {
    operation: "list",
    organizationId: request.organizationId,
    agentId: request.agentId,
    turn: request.turn,
    requestId: "request",
  };
  const call = proxy.request(gateway);
  expect(posted[0]?.gateway).toEqual(gateway);
  proxy.receive({ gatewayResponse: posted[0]!.id, result: decided });
  expect(await call).toEqual(decided);
  const unfinished = proxy.request(gateway);
  proxy.dispose();
  await rejects(unfinished, /Harness shutdown/);
});

test("a call that main answers at the end of the approval wait gets main's answer", async () => {
  const posted: number[] = [];
  const proxy = createWorkspaceProxy(({ id }) => posted.push(id));
  const call = proxy.request(request);
  jest.advanceTimersByTime(approvalWaitMs + 5_000);
  proxy.receive({ apiResponse: posted[0]!, result: decided });
  expect(await call).toEqual(decided);
});

test("a call that main never answers fails after the worker's limit", async () => {
  const proxy = createWorkspaceProxy(() => {});
  const call = proxy.request(request);
  jest.advanceTimersByTime(workspaceRequestTimeoutMs);
  await rejects(call, /Request timed out/);
});
