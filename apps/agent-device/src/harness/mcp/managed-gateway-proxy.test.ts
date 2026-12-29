import { apiProtocol, apiProtocolHeader } from "@substrate/contracts/compatibility";

import { createManagedGatewayProxy } from "./managed-gateway-proxy.ts";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";

const request = {
  operation: "call" as const,
  organizationId: "org-a",
  agentId: "agent-a",
  turn: { turnId: crypto.randomUUID(), attempt: 3 },
  connectionId: "connection-a",
  tool: "search",
  arguments: { query: "example" },
  requestId: "request-a",
};

test("main forwards the bound turn and its installation, never an upstream URL or credential", async () => {
  const sent: { url: string; init: RequestInit }[] = [];
  const proxy = createManagedGatewayProxy({
    backend: "https://workspace.example",
    installationId: "home-a",
    isActive: () => true,
    fetchAPI: async (url, init) => {
      sent.push({ url, init });
      return Response.json({ success: true, data: { result: { items: ["found"] } } });
    },
  });
  expect(await proxy(request)).toEqual({ success: true, data: { result: { items: ["found"] } } });
  expect(sent[0]?.url).toBe("https://workspace.example/api/v1/mcp-gateway/call");
  expect(sent[0]?.init.redirect).toBe("error");
  expect(new Headers(sent[0]?.init.headers).get(apiProtocolHeader)).toBe(String(apiProtocol));
  expect(await new Response(sent[0]?.init.body).json()).toEqual({
    organizationId: request.organizationId,
    agentId: request.agentId,
    ...request.turn,
    connectionId: request.connectionId,
    tool: request.tool,
    arguments: request.arguments,
    requestId: request.requestId,
    installationId: "home-a",
  });
});

test("an inactive account cannot dispatch or receive a late managed result", async () => {
  let active = false;
  let calls = 0;
  const proxy = createManagedGatewayProxy({
    backend: "https://workspace.example",
    installationId: "home-a",
    isActive: () => active,
    fetchAPI: async () => {
      calls++;
      active = false;
      return Response.json({ success: true, data: { result: "private" } });
    },
  });
  await rejects(proxy(request), /closed/);
  expect(calls).toBe(0);
  active = true;
  await rejects(proxy(request), /closed/);
  expect(calls).toBe(1);
});

test("gateway refusal and invalid results never trigger an automatic retry or expose response text", async () => {
  for (const response of [
    new Response("provider-secret", { status: 403 }),
    Response.json({ secret: "provider-secret" }),
  ]) {
    let calls = 0;
    const proxy = createManagedGatewayProxy({
      backend: "https://workspace.example",
      installationId: "home-a",
      isActive: () => true,
      fetchAPI: async () => {
        calls++;
        return response;
      },
    });
    await rejects(proxy(request), (error: Error) => !error.message.includes("provider-secret"));
    expect(calls).toBe(1);
  }
});

test("a lost call response reports uncertainty without retrying or disclosing network details", async () => {
  let calls = 0;
  const proxy = createManagedGatewayProxy({
    backend: "https://workspace.example",
    installationId: "home-a",
    isActive: () => true,
    fetchAPI: async () => {
      calls++;
      throw new Error("provider-secret");
    },
  });
  await rejects(
    proxy(request),
    (error: Error) =>
      error.message.includes("Do not retry") && !error.message.includes("provider-secret"),
  );
  expect(calls).toBe(1);
});

test("an admission refusal keeps the server's actionable error and performs no retry", async () => {
  let calls = 0;
  const error = { code: "FORBIDDEN", message: "Sign in to this managed connection first." };
  const proxy = createManagedGatewayProxy({
    backend: "https://workspace.example",
    installationId: "home-a",
    isActive: () => true,
    fetchAPI: async () => {
      calls++;
      return Response.json({ success: false, error }, { status: 403 });
    },
  });
  expect(await proxy(request)).toEqual({ success: false, error });
  expect(calls).toBe(1);
});
