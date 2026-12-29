import {
  deviceCredentialOutput,
  createPairingOutput,
  type CreatePairingInput,
  type ManagedDeviceView,
} from "@substrate/contracts/device-api";

import { claimOne } from "../test-support/agent-work";
import { rejected, result } from "../test-support/api";
import { appOrigin } from "../test-support/environment";
import { test } from "../test-support/fixtures";
import { expect } from "@playwright/test";
import type { z } from "zod";

type Credentials = z.infer<typeof deviceCredentialOutput>;
const descriptor = (): CreatePairingInput => ({
  installationId: crypto.randomUUID(),
  name: "Agent device",
  platform: "linux",
  protocolVersion: 1,
  runtimeVersion: "1.0.0",
  deviceKind: "standalone_daemon",
  publicKeyThumbprint: "a".repeat(43),
  capabilities: { harnesses: ["opencode"], interfacePreview: true, filesystemBrowse: true },
});
const ownerHeaders = { origin: appOrigin };
const machineHeaders = (credential: Credentials) => ({
  authorization: `Bearer ${credential.deviceAccessToken}`,
  "x-substrate-runtime-epoch": String(credential.runtimeEpoch),
});

test("pairing requires owner approval, consumes once, rotates tokens and detects reuse", async ({
  account,
  request: machine,
}) => {
  const input = descriptor();
  const pairing = createPairingOutput.parse(
    await result(await machine.post("/api/v1/devices/pairings", { data: input })),
  );
  const exchange = () =>
    machine.post(`/api/v1/devices/pairings/${pairing.pairingId}/exchange`, {
      data: { deviceCode: pairing.deviceCode },
    });
  await rejected(await exchange());
  const lookup = await result<{ status: string }>(
    await account.request.get(`/api/v1/devices/pairings/${pairing.userCode}`),
  );
  expect(lookup.status).toBe("pending");
  await result(
    await account.request.post(`/api/v1/devices/pairings/${pairing.pairingId}/approve`, {
      headers: ownerHeaders,
      data: { organizationIds: [account.organizationId] },
    }),
  );
  const first = deviceCredentialOutput.parse(await result(await exchange()));
  expect(first.userId).toBeTruthy();
  expect(first.organizationIds).toEqual([account.organizationId]);
  await rejected(await exchange());
  const me = await result<ManagedDeviceView>(
    await machine.get("/api/v1/devices/me", { headers: machineHeaders(first) }),
  );
  expect(me.deviceKind).toBe("standalone_daemon");
  expect(me.userId).toBe(first.userId);
  const refresh = (deviceRefreshToken: string) =>
    machine.post("/api/v1/devices/credentials/refresh", { data: { deviceRefreshToken } });
  const second = deviceCredentialOutput.parse(
    await result(await refresh(first.deviceRefreshToken)),
  );
  expect(second.userId).toBe(first.userId);
  await rejected(await machine.get("/api/v1/devices/me", { headers: machineHeaders(first) }));
  expect((await machine.get("/api/v1/devices/me", { headers: machineHeaders(second) })).ok()).toBe(
    true,
  );
  await rejected(await refresh(first.deviceRefreshToken));
  await rejected(await machine.get("/api/v1/devices/me", { headers: machineHeaders(second) }));
  await rejected(await refresh(second.deviceRefreshToken));
});

test("local pairing enforces owner origin, account ownership, grants, revocation and runtime fencing", async ({
  actors,
  workspace,
  request: machine,
}) => {
  const owner = actors.owner;
  const [orgB] = await workspace(owner);
  const input = {
    ...descriptor(),
    deviceKind: "desktop_bundled",
    organizationIds: [owner.organizationId],
  };
  await rejected(
    await owner.request.post("/api/v1/devices/local-pair", {
      headers: { origin: "https://untrusted.example" },
      data: input,
    }),
  );
  const credential = deviceCredentialOutput.parse(
    await result(
      await owner.request.post("/api/v1/devices/local-pair", {
        headers: ownerHeaders,
        data: input,
      }),
    ),
  );
  const headers = machineHeaders(credential);
  const readHost = (
    organizationId: string,
    path: string,
    custom: Record<string, string> = headers,
  ) =>
    machine.get(`/api/v1/${path}?organizationId=${encodeURIComponent(organizationId)}`, {
      headers: custom,
    });
  for (const path of ["agents/host/catalog", "organizations/host/apps"]) {
    expect((await readHost(owner.organizationId, path)).ok()).toBe(true);
    await rejected(
      await readHost(owner.organizationId, path, { authorization: headers.authorization }),
    );
    await rejected(await readHost(orgB.organizationId, path));
    await rejected(
      await readHost(owner.organizationId, path, {
        ...headers,
        "x-substrate-runtime-epoch": String(credential.runtimeEpoch + 1),
      }),
    );
  }
  const reconcile = (organizationId: string, custom = headers) =>
    machine.post("/api/v1/agent-work/host/reconcile", {
      headers: custom,
      data: { organizationId, installationId: input.installationId },
    });
  expect((await reconcile(owner.organizationId)).ok()).toBe(true);
  await rejected(await reconcile(orgB.organizationId));
  await rejected(
    await reconcile(owner.organizationId, {
      ...headers,
      "x-substrate-runtime-epoch": String(credential.runtimeEpoch + 1),
    }),
  );
  await rejected(
    await actors.outsider.request.post(`/api/v1/devices/${credential.deviceId}/revoke`, {
      headers: ownerHeaders,
    }),
  );
  await rejected(
    await actors.outsider.request.patch(`/api/v1/devices/${credential.deviceId}/organizations`, {
      headers: ownerHeaders,
      data: { organizationIds: [actors.outsider.organizationId] },
    }),
  );
  await rejected(
    await owner.request.post(`/api/v1/devices/${credential.deviceId}/connect-grant`, {
      headers: ownerHeaders,
      data: { clientPublicKeyThumbprint: "b".repeat(43), organizationIds: [orgB.organizationId] },
    }),
  );
  await result(
    await owner.request.patch(`/api/v1/devices/${credential.deviceId}/organizations`, {
      headers: ownerHeaders,
      data: { organizationIds: [orgB.organizationId] },
    }),
  );
  await rejected(await reconcile(orgB.organizationId));
  await rejected(
    await machine.get("/api/v1/devices/me", { headers: { authorization: headers.authorization } }),
  );
  const current = (
    await result<ManagedDeviceView[]>(await owner.request.get("/api/v1/devices"))
  ).find((device) => device.deviceId === credential.deviceId)!;
  const nextHeaders = { ...headers, "x-substrate-runtime-epoch": String(current.runtimeEpoch) };
  expect((await reconcile(orgB.organizationId, nextHeaders)).ok()).toBe(true);
  await rejected(await reconcile(owner.organizationId, nextHeaders));
  await result(
    await owner.request.post(`/api/v1/devices/${credential.deviceId}/revoke`, {
      headers: ownerHeaders,
    }),
  );
  await rejected(await reconcile(orgB.organizationId, nextHeaders));
  for (const path of ["agents/host/catalog", "organizations/host/apps"])
    await rejected(await readHost(orgB.organizationId, path, nextHeaders));
  await rejected(
    await machine.post("/api/v1/mcp/call", {
      headers: nextHeaders,
      data: {
        organizationId: orgB.organizationId,
        agentId: crypto.randomUUID(),
        tool: "list_projects",
        input: {},
        turn: { turnId: crypto.randomUUID(), attempt: 1 },
      },
    }),
  );
  const views = await result<ManagedDeviceView[]>(await owner.request.get("/api/v1/devices"));
  expect(views.find((view) => view.deviceId === credential.deviceId)?.revokedAt).toBeTruthy();
});

test("device bearer MCP calls require TurnContext and turn history retains its execution device after a move", async ({
  account,
  request: machine,
}) => {
  const input = {
    ...descriptor(),
    deviceKind: "desktop_bundled",
    organizationIds: [account.organizationId],
  };
  const credential = deviceCredentialOutput.parse(
    await result(
      await account.request.post("/api/v1/devices/local-pair", {
        headers: ownerHeaders,
        data: input,
      }),
    ),
  );
  const headers = machineHeaders(credential);
  const agent = await result<{ id: string }>(
    await account.request.post("/api/v1/agents/actors/save", {
      headers: { ...ownerHeaders, "x-substrate-installation": input.installationId },
      data: { name: "Research", instructions: "Help", harness: "opencode", enabled: true },
    }),
  );
  const dm = await result<{ id: string }>(
    await account.request.post("/api/v1/messaging/conversations", {
      headers: ownerHeaders,
      data: { organizationId: account.organizationId, kind: "agent_dm", agentIds: [agent.id] },
    }),
  );
  await result(
    await account.request.post("/api/v1/messaging/messages", {
      headers: ownerHeaders,
      data: { organizationId: account.organizationId, conversationId: dm.id, body: "Research" },
    }),
  );
  // Existing helper waits for admitted work; bearer headers make the actual claim and start.
  const callHost = (
    path: string,
    data: { attempt?: number; status?: string; outcome?: string; messageIds?: string[] } = {},
  ) =>
    machine.post(`/api/v1/agent-work/${path}`, {
      headers,
      data: {
        organizationId: account.organizationId,
        installationId: input.installationId,
        ...data,
      },
    });
  const claimed = await claimOne(callHost);
  await result(
    await callHost(`host/turns/${claimed.turn.id}/start`, { attempt: claimed.turn.attempt }),
  );
  const body = {
    organizationId: account.organizationId,
    agentId: agent.id,
    tool: "list_projects",
    input: {},
  };
  await rejected(await machine.post("/api/v1/mcp/call", { headers, data: body }));
  const toolData = { ...body, turn: { turnId: claimed.turn.id, attempt: claimed.turn.attempt } };
  await result(await machine.post("/api/v1/mcp/call", { headers, data: toolData }));
  const replacement = deviceCredentialOutput.parse(
    await result(
      await account.request.post("/api/v1/devices/local-pair", {
        headers: ownerHeaders,
        data: {
          ...input,
          installationId: crypto.randomUUID(),
          name: "Replacement",
          adoptAgentsFromDeviceId: credential.deviceId,
        },
      }),
    ),
  );
  expect(replacement.deviceId).not.toBe(credential.deviceId);
  const turn = await result<{ executionDeviceId: string; deviceName?: string }>(
    await account.request.get(`/api/v1/agent-work/turns/${claimed.turn.id}`, {
      params: { organizationId: account.organizationId },
    }),
  );
  expect(turn.executionDeviceId).toBe(credential.deviceId);
  expect(turn.deviceName).toBe(input.name);

  // User-configurable customName surfaces across device list, /me, and turn views.
  const renamed = await result<ManagedDeviceView>(
    await account.request.patch(`/api/v1/devices/${credential.deviceId}`, {
      headers: ownerHeaders,
      data: { customName: "Studio Mac" },
    }),
  );
  expect(renamed.name).toBe("Studio Mac");
  expect(renamed.reportedName).toBe(input.name);
  expect(renamed.customName).toBe("Studio Mac");
  const renamedTurn = await result<{ executionDeviceId: string; deviceName?: string }>(
    await account.request.get(`/api/v1/agent-work/turns/${claimed.turn.id}`, {
      params: { organizationId: account.organizationId },
    }),
  );
  expect(renamedTurn.deviceName).toBe("Studio Mac");
  await rejected(await machine.post("/api/v1/mcp/call", { headers, data: toolData }));
  await rejected(
    await callHost(`host/turns/${claimed.turn.id}/finish`, {
      attempt: claimed.turn.attempt,
      status: "completed",
      outcome: "silent",
    }),
  );
});
