import type { hostFinishInput } from "@substrate/contracts/agent-work/control";
import { desktopInstallationHeader } from "@substrate/contracts/desktop/links";
import { ConflictError } from "@substrate/database";

import type { DeviceScope } from "../../shared/scope/types";
import { createTestEndpoints, createTestScopes, createTestServices } from "../../test-support";
import { createAgentWorkRoutes } from "./routes";
import { expect, mock, test } from "bun:test";
import type { z } from "zod";

const installationId = crypto.randomUUID();
const turnId = crypto.randomUUID();

function app(finish: (...args: unknown[]) => Promise<never>) {
  return hostApp({ finish });
}

function hostApp(host: Partial<DeviceScope["device"]["host"]>) {
  const scopes = createTestScopes({
    repositories: {
      // SAFETY: each test supplies the host methods its route reaches.
      forDeviceSession: async () => ({ host }) as never,
    },
  });
  const services = createTestServices();
  return createAgentWorkRoutes(
    services.agentWork,
    services.devices,
    services.host,
    scopes,
    createTestEndpoints(scopes),
  );
}

const finish = (body: Partial<z.input<typeof hostFinishInput>> | { status: "running" }) => ({
  method: "POST",
  headers: { "content-type": "application/json", [desktopInstallationHeader]: installationId },
  body: JSON.stringify({ organizationId: "org", installationId, attempt: 1, ...body }),
});

test("a finish for a turn this device no longer runs is a conflict, and the body names no device", async () => {
  const report = mock(async () => {
    throw new ConflictError("This device no longer runs this turn.");
  });
  const response = await app(report).request(
    `/host/turns/${turnId}/finish`,
    finish({ status: "completed" }),
  );
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ success: false, error: { code: "CONFLICT" } });
  expect(report).toHaveBeenCalledTimes(1);
  expect(report).toHaveBeenCalledWith(turnId, {
    attempt: 1,
    status: "completed",
    outcome: null,
    error: null,
    attentionReason: null,
    interruption: null,
    consumedItemIds: [],
    stillQueuedItemIds: [],
    usage: null,
  });
});

test("a finish with a status a host cannot report is rejected before the repository", async () => {
  const report = mock(async () => {
    throw new Error("unreachable");
  });
  const response = await app(report).request(
    `/host/turns/${turnId}/finish`,
    finish({ status: "running" }),
  );
  expect(response.status).toBe(400);
  expect(report).not.toHaveBeenCalled();
});

test("a finish forwards all reported token counters and rejects negative usage", async () => {
  const report = mock(async () => {
    throw new ConflictError("This device no longer runs this turn.");
  });
  const routes = app(report);
  const usage = {
    totalTokens: 30,
    inputTokens: 20,
    outputTokens: 10,
    cachedInputTokens: 5,
    cachedWriteTokens: 3,
    reasoningTokens: 2,
  };
  const accepted = await routes.request(
    `/host/turns/${turnId}/finish`,
    finish({ status: "completed", usage }),
  );
  expect(accepted.status).toBe(409);
  expect(report).toHaveBeenCalledWith(turnId, expect.objectContaining({ usage }));
  report.mockClear();
  const invalid = await routes.request(
    `/host/turns/${turnId}/finish`,
    finish({ status: "completed", usage: { ...usage, cachedWriteTokens: -1 } }),
  );
  expect(invalid.status).toBe(400);
  expect(report).not.toHaveBeenCalled();
});

test("reflect validates the host contract and submits only the agent and transcript cursor", async () => {
  const userAgentId = crypto.randomUUID();
  const submitReflect = mock(async () => ({
    result: { created: true },
    hints: [],
    outbox: [],
  }));
  const scopes = createTestScopes({
    repositories: {
      // SAFETY: this route reaches only host.submitReflect.
      forDeviceSession: async () => ({ host: { submitReflect } }) as never,
    },
  });
  const services = createTestServices();
  const routes = createAgentWorkRoutes(
    services.agentWork,
    services.devices,
    services.host,
    scopes,
    createTestEndpoints(scopes),
  );
  const request = (through: string) =>
    routes.request("/host/reflect", {
      method: "POST",
      headers: { "content-type": "application/json", [desktopInstallationHeader]: installationId },
      body: JSON.stringify({ organizationId: "org", installationId, userAgentId, through }),
    });
  const invalid = await request("");
  expect(invalid.status).toBe(400);
  expect(submitReflect).not.toHaveBeenCalled();
  const response = await request("42");
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ success: true, data: { created: true } });
  expect(submitReflect).toHaveBeenCalledWith({ userAgentId, through: "42" });
});

test("reconciliation publishes one committed decision and accepts only execution facts", async () => {
  const reconcile = mock(async () => ({
    result: { turns: [], inputs: [], nextAvailableAt: null },
    hints: [],
  }));
  const routes = hostApp({ reconcile });
  const facts = {
    busySessionIds: ["held"],
    turns: [{ turnId, attempt: 1, harnessCanSteer: true, awaitingRequestIds: [] }],
  };
  const request = (body: typeof facts & { deviceCap?: number }) =>
    routes.request("/host/reconcile", {
      method: "POST",
      headers: { "content-type": "application/json", [desktopInstallationHeader]: installationId },
      body: JSON.stringify({ organizationId: "org", installationId, ...body }),
    });
  expect((await request({ ...facts, deviceCap: 999 })).status).toBe(400);
  expect(reconcile).not.toHaveBeenCalled();
  const accepted = await request(facts);
  expect(accepted.status).toBe(200);
  expect(await accepted.json()).toEqual({
    success: true,
    data: { turns: [], inputs: [], nextAvailableAt: null },
  });
  expect(reconcile).toHaveBeenCalledWith(facts);
});

test("receipts require an attempt and do not forward caller identity to the repository", async () => {
  const receipt = mock(async () => ({ result: {}, hints: [] }));
  const routes = hostApp({ receipt });
  const input = { turnId, receipt: { kind: "approval", id: crypto.randomUUID() } };
  const request = (body: typeof input & { attempt?: number }) =>
    routes.request("/host/receipts", {
      method: "POST",
      headers: { "content-type": "application/json", [desktopInstallationHeader]: installationId },
      body: JSON.stringify({ organizationId: "org", installationId, ...body }),
    });
  expect((await request(input)).status).toBe(400);
  expect(receipt).not.toHaveBeenCalled();
  expect((await request({ ...input, attempt: 1 })).status).toBe(200);
  expect(receipt).toHaveBeenCalledWith({ ...input, attempt: 1 });
});

test("the replaced host coordination endpoints are no longer exposed", async () => {
  const routes = hostApp({});
  for (const path of ["/host/sync", "/host/claim", `/host/turns/${turnId}/steer`])
    expect((await routes.request(path, finish({}))).status).toBe(404);
});
