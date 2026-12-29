import { deviceCredentialOutput } from "@substrate/contracts/device-api";

import { appOrigin } from "./environment";
import { expect, type APIRequestContext } from "@playwright/test";
import { z } from "zod";

export type HostTurn = { turn: { id: string; attempt: number }; session: { key: string } };
type HostBody = { attempt?: number; status?: string; outcome?: string; messageIds?: string[] };
const deviceCredentials = new WeakMap<
  APIRequestContext,
  Map<string, { deviceAccessToken: string; runtimeEpoch: number }>
>();

export function deviceHeaders(
  request: APIRequestContext,
  installationId: string,
): Record<string, string> {
  const credentials = deviceCredentials.get(request)?.get(installationId);
  return credentials
    ? {
        authorization: `Bearer ${credentials.deviceAccessToken}`,
        "x-substrate-runtime-epoch": String(credentials.runtimeEpoch),
      }
    : {};
}

export function host(request: APIRequestContext, organizationId: string, installationId: string) {
  return (path: string, data: HostBody = {}, from = appOrigin) =>
    request.post(`/api/v1/agent-work/${path}`, {
      headers: { origin: from, ...deviceHeaders(request, installationId) },
      data: { organizationId, installationId, ...data },
    });
}

export async function claimOne(call: ReturnType<typeof host>): Promise<HostTurn> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const claimed = await call("host/reconcile");
    expect(claimed.ok()).toBe(true);
    const turns: HostTurn[] = (await claimed.json()).data.turns;
    const turn = turns.at(0);
    if (turn) return turn;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("No turn was claimed.");
}

export async function registerDevice(request: APIRequestContext, installationId: string) {
  const organizations = await request.get("/api/auth/organization/list");
  expect(organizations.ok()).toBe(true);
  const organizationIds = z
    .array(z.object({ id: z.string() }))
    .parse(await organizations.json())
    .map((org) => org.id);
  const registered = await request.post("/api/v1/devices/local-pair", {
    headers: { origin: appOrigin },
    data: {
      installationId,
      name: "Laptop",
      platform: "win32",
      deviceKind: "desktop_bundled",
      protocolVersion: 1,
      runtimeVersion: "test",
      publicKeyThumbprint: "a".repeat(43),
      capabilities: {
        harnesses: ["opencode", "claude"],
        filesystemBrowse: true,
        interfacePreview: false,
      },
      organizationIds,
    },
  });
  expect(registered.ok()).toBe(true);
  const credential = deviceCredentialOutput.parse((await registered.json()).data);
  let devices = deviceCredentials.get(request);
  if (!devices) {
    devices = new Map<string, { deviceAccessToken: string; runtimeEpoch: number }>();
    deviceCredentials.set(request, devices);
  }
  devices.set(installationId, credential);
}
