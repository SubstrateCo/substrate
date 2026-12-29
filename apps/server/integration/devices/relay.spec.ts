import {
  deviceCredentialOutput,
  type CreatePairingInput,
  type ManagedDeviceView,
} from "@substrate/contracts/device-api";

import { DeviceConnectionManager } from "../../../../packages/device-client/src/connection";
import { deviceFixture } from "../../../../packages/device-client/src/test-support";
import { createDeviceTransport } from "../../../../packages/device-client/src/transport";
import { oauthChallenges } from "../../../agent-device/src/mcp/challenges";
import type { createMcpConnectionService } from "../../../agent-device/src/mcp/connection-service";
import { createPlatformClient } from "../../../agent-device/src/platform/client";
import { persistentReplayStore } from "../../../agent-device/src/storage/replay";
import { temporaryDirectory } from "../../../agent-device/src/test-support";
import { outboundTunnel } from "../../../agent-device/src/tunnel/outbound";
import { result, rejected } from "../test-support/api";
import { appOrigin } from "../test-support/environment";
import { test, type Actor } from "../test-support/fixtures";
import { expect } from "@playwright/test";
import { Effect, Fiber } from "effect";

async function pairedRelay(account: Actor, apiURL: string) {
  const input: CreatePairingInput = {
    installationId: crypto.randomUUID(),
    name: "Relay fixture",
    platform: "linux",
    protocolVersion: 1,
    runtimeVersion: "test",
    deviceKind: "desktop_bundled",
    publicKeyThumbprint: "a".repeat(43),
    capabilities: { harnesses: [], interfacePreview: false, filesystemBrowse: false },
  };
  const credentials = deviceCredentialOutput.parse(
    await result(
      await account.request.post("/api/v1/devices/local-pair", {
        headers: { origin: appOrigin },
        data: { ...input, organizationIds: [account.organizationId] },
      }),
    ),
  );
  const challenges = oauthChallenges({
    platformOrigin: apiURL,
    deviceId: credentials.deviceId,
    userId: credentials.userId,
  });
  const state = crypto.randomUUID();
  const callback = Promise.withResolvers<URLSearchParams>();
  const service: Pick<ReturnType<typeof createMcpConnectionService>, "signIn" | "cancelSignIn"> = {
    async signIn(_input, listen) {
      const listener = await listen!(0);
      challenges.openBrowser(
        account.organizationId,
        `https://provider.example/authorize?state=${state}&redirect_uri=${encodeURIComponent(listener.redirectUri)}`,
      );
      callback.resolve(await listener.received);
    },
    async cancelSignIn() {},
  };
  // SAFETY: the challenge coordinator only needs the supplied sign-in lifecycle methods.
  const connections = service as ReturnType<typeof createMcpConnectionService>;
  const directory = await temporaryDirectory();
  const replay = persistentReplayStore(directory.path);
  const device = deviceFixture({
    consume: (jti, expiresAt) => replay.consume(jti, expiresAt),
    handlers: {
      mcpOAuthChallenge: ({ organizationId, id }, session) =>
        challenges.start(organizationId, id, connections, { userId: session.userId }),
      mcpOAuthComplete: async (input, session) => {
        await challenges.complete(input.organizationId, session.userId, input);
        return {};
      },
    },
  });
  device.state.credentials = credentials;
  device.state.userId = credentials.userId;
  device.state.platformOrigin = apiURL;
  device.descriptor.deviceId = credentials.deviceId;
  const seen: Headers[] = [];
  const aborted = Promise.withResolvers<void>();
  const platform = createPlatformClient({
    state: device.state,
    save: async () => {},
    onFenced() {},
  });
  const tunnel = Effect.runFork(
    outboundTunnel(platform, {
      origin: device.transport.origin,
      fetch(request) {
        seen.push(request.headers);
        if (request.url.endsWith("/events"))
          request.signal.addEventListener("abort", () => aborted.resolve(), { once: true });
        return device.app.fetch(request);
      },
    }),
  );
  const relay = `${apiURL}/api/v1/devices/${credentials.deviceId}/relay`;
  const cookies = (await account.request.storageState()).cookies
    .map((cookie) => `${cookie.name}=${cookie.value}`)
    .join("; ");
  const transport = createDeviceTransport({
    origin: relay,
    relay: true,
    fetch(request, init) {
      const headers = new Headers(request.headers);
      headers.set("cookie", cookies);
      headers.set("origin", appOrigin);
      return fetch(request, { ...init, headers });
    },
  });
  const manager = new DeviceConnectionManager({
    transport: () => transport,
    connectGrant: async ({ clientPublicKeyThumbprint }) => {
      const grant = await result<{ grant: string; expiresAt: string }>(
        await account.request.post(`/api/v1/devices/${credentials.deviceId}/connect-grant`, {
          headers: { origin: appOrigin },
          data: { clientPublicKeyThumbprint, organizationIds: [account.organizationId] },
        }),
      );
      return grant;
    },
  });
  const connection = manager.connection({
    platformOrigin: apiURL,
    userId: credentials.userId,
    deviceId: credentials.deviceId,
    organizationIds: [account.organizationId],
    endpoint: relay,
    routes: [{ kind: "relay", endpoint: relay }],
  });
  await expect
    .poll(
      async () =>
        (await result<ManagedDeviceView[]>(await account.request.get("/api/v1/devices"))).find(
          (device) => device.deviceId === credentials.deviceId,
        )?.relayConnected,
    )
    .toBe(true);
  return {
    credentials,
    device,
    connection,
    seen,
    aborted: aborted.promise,
    state,
    callback: callback.promise,
    async close() {
      manager.disconnectAll();
      await Effect.runPromise(Fiber.interrupt(tunnel));
      await platform.close();
      device.close();
      await challenges.close();
      await directory.close();
    },
  };
}

for (const change of ["revoke", "organizations"]) {
  test(`owner relay enforces ownership and mutation origin; ${change} closes tunnel and live SSE`, async ({
    account,
    actors,
    apiURL,
    request,
  }) => {
    const fixture = await pairedRelay(account, apiURL);
    try {
      const path = `/api/v1/devices/${fixture.credentials.deviceId}/relay/v1/descriptor`;
      await rejected(await request.get(path));
      await rejected(await actors.outsider.request.get(path));
      await rejected(
        await account.request.post(
          `/api/v1/devices/${fixture.credentials.deviceId}/relay/v1/auth/redeem`,
          {
            headers: { origin: "https://attacker.example" },
            data: {},
          },
        ),
      );
      expect(
        await fixture.connection.client.homedAgents({ organizationId: account.organizationId }),
      ).toEqual([]);
      const response = await Effect.runPromise(
        fixture.connection.client.transport.request("/v1/events", {
          headers: { authorization: `Bearer ${fixture.connection.activeSession!.token}` },
        }),
      );
      const reader = response.body!.getReader();
      await reader.read();
      const live = reader.read();
      fixture.device.events.publish({
        version: 1,
        id: "live",
        organizationId: account.organizationId,
        type: "mcp",
      });
      expect(new TextDecoder().decode((await live).value)).toContain('"id":"live"');
      const ended = reader.read().then(
        () => false,
        () => true,
      );
      if (change === "revoke")
        await result(
          await account.request.post(`/api/v1/devices/${fixture.credentials.deviceId}/revoke`, {
            headers: { origin: appOrigin },
          }),
        );
      else
        await result(
          await account.request.patch(
            `/api/v1/devices/${fixture.credentials.deviceId}/organizations`,
            { headers: { origin: appOrigin }, data: { organizationIds: [] } },
          ),
        );
      expect(await ended).toBe(true);
      await fixture.aborted;
      const devices = await result<ManagedDeviceView[]>(
        await account.request.get("/api/v1/devices"),
      );
      expect(
        devices.find((device) => device.deviceId === fixture.credentials.deviceId)?.relayConnected,
      ).toBe(false);
      expect(
        fixture.seen.every((headers) => !headers.has("cookie") && !headers.has("origin")),
      ).toBe(true);
    } finally {
      await fixture.close();
    }
  });
}

test("removing a workspace member aborts their active device relay stream", async ({
  actors: { owner, member },
  apiURL,
}) => {
  const fixture = await pairedRelay(member, apiURL);
  try {
    await fixture.connection.client.homedAgents({ organizationId: member.organizationId });
    const response = await Effect.runPromise(
      fixture.connection.client.transport.request("/v1/events", {
        headers: { authorization: `Bearer ${fixture.connection.activeSession!.token}` },
      }),
    );
    const reader = response.body!.getReader();
    expect((await reader.read()).done).toBe(false);
    const ended = reader.read().then(
      () => false,
      () => true,
    );
    const removed = await owner.request.post("/api/auth/organization/remove-member", {
      headers: { origin: appOrigin },
      data: { organizationId: owner.organizationId, memberIdOrEmail: member.email },
    });
    expect(removed.ok()).toBe(true);
    fixture.device.events.publish({
      version: 1,
      id: "after-removal",
      organizationId: member.organizationId,
      type: "mcp",
    });
    expect(await ended).toBe(true);
    await fixture.aborted;
  } finally {
    await fixture.close();
  }
});

test("managed MCP OAuth callback crosses the owner relay and rejects wrong state and another owner", async ({
  account,
  actors,
  apiURL,
}) => {
  const fixture = await pairedRelay(account, apiURL);
  try {
    const challenge = await fixture.connection.client.mcpOAuthChallenge({
      organizationId: account.organizationId,
      id: "docs",
    });
    const redirect = new URL(new URL(challenge.authUrl).searchParams.get("redirect_uri")!);
    redirect.searchParams.set("state", fixture.state);
    redirect.searchParams.set("code", "provider-code");
    const wrong = new URL(redirect);
    wrong.searchParams.set("state", "wrong");
    await rejected(await account.request.get(wrong.href));
    await rejected(await actors.outsider.request.get(redirect.href));
    const completed = await account.request.get(redirect.href);
    expect(completed.status()).toBe(200);
    expect(completed.headers()["content-type"]).toContain("text/html");
    expect((await fixture.callback).get("code")).toBe("provider-code");
    await rejected(await account.request.get(redirect.href));
  } finally {
    await fixture.close();
  }
});
