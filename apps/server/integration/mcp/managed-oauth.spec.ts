import { googleWorkspaceConnection } from "@substrate/contracts/mcp-connections/google";

import { test } from "../test-support/fixtures";
import { existingOAuthConnection } from "./existing-oauth";
import { managedStorage } from "./managed-storage";
import {
  connections,
  createConnection,
  headers,
  managementPath,
  dispatch,
  mutation,
  runningTurn,
} from "./managed-support";
import { recordingUpstream } from "./recording-upstream";
import { expect, type APIRequestContext } from "@playwright/test";
import { createHash } from "node:crypto";

async function authorization(request: APIRequestContext, connectionId: string) {
  const response = await mutation(request, connectionId, "connect");
  expect(response.ok(), await response.text()).toBe(true);
  let url = new URL((await response.json()).data.url);
  // Desktop connect can return a one-use browser handoff before the provider redirect.
  if (url.hostname !== "managed-mcp.invalid") {
    const handoff = await request.get(url.href, { maxRedirects: 0 });
    expect(handoff.status()).toBe(302);
    url = new URL(handoff.headers().location!);
  }
  expect(url.searchParams.get("code_challenge_method")).toBe("S256");
  expect(url.searchParams.get("state")).toBeTruthy();
  return url;
}

function callback(request: APIRequestContext, authorizationUrl: URL, code: string) {
  const callbackPath = new URL(authorizationUrl.searchParams.get("redirect_uri")!).pathname;
  return request.get(callbackPath, {
    params: {
      state: authorizationUrl.searchParams.get("state")!,
      code,
      iss: authorizationUrl.origin,
    },
  });
}

function callbackFailureStatus(authorizationUrl: URL) {
  return new URL(authorizationUrl.searchParams.get("redirect_uri")!).pathname.endsWith(
    "/browser-callback",
  )
    ? 400
    : 403;
}

test("Google browser handoff binds the member selection and never sends the private alias to Google", async ({
  actors,
  workspace,
}) => {
  const [owner, member] = await workspace(actors.owner, actors.member);
  const connection = await createConnection(
    owner.request,
    googleWorkspaceConnection({
      tier: "workspace",
      clientId: "client",
      secret: "secret",
      services: ["gmail", "docs"],
      access: "write",
    }),
  );
  const consent = {
    services: ["gmail"],
    access: "read",
    alias: "Private label",
    revision: 1,
    confirmExpansion: false,
  };
  const path = `${managementPath}/${connection.id}/google`;
  const start = await member.request.post(path, { headers, data: consent });
  expect(start.ok(), await start.text()).toBe(true);
  const handoff = await member.request.get((await start.json()).data.url, { maxRedirects: 0 });
  expect(handoff.status()).toBe(302);
  const redirect = new URL(handoff.headers().location!);
  expect(redirect.origin).toBe("https://accounts.google.com");
  expect(redirect.searchParams.get("scope")).toBe(
    "openid email https://www.googleapis.com/auth/gmail.readonly",
  );
  expect(redirect.searchParams.get("prompt")).toContain("select_account");
  expect(redirect.searchParams.toString()).not.toContain("Private");
  const unauthorized = await member.request.post(path, {
    headers,
    data: { ...consent, services: ["drive"] },
  });
  const rejected = await member.request.get((await unauthorized.json()).data.url, {
    maxRedirects: 0,
  });
  expect(rejected.status()).toBe(400);
  expect(
    (await connections(owner.request)).connections.find((row) => row.id === connection.id)
      ?.connected,
  ).toBe(false);
});

test("workspace OAuth grants are encrypted per member, callbacks are single use and disconnect does not borrow another member's identity", async ({
  actors,
  workspace,
}) => {
  const [owner, member] = await workspace(actors.owner, actors.member);
  const clientSecret = `client-${crypto.randomUUID()}`;
  const tokens = new Map([
    ["owner-code", `owner-access-${crypto.randomUUID()}`],
    ["member-code", `member-access-${crypto.randomUUID()}`],
  ]);
  const refresh = `refresh-${crypto.randomUUID()}`;
  const upstream = await recordingUpstream({
    token: (body) => ({
      access_token: tokens.get(body.get("code")!),
      refresh_token: refresh,
      token_type: "Bearer",
      expires_in: 3600,
      scope: "records.read",
    }),
  });
  try {
    const connection = await existingOAuthConnection(owner.request, owner.organizationId, {
      tier: "workspace",
      endpoint: upstream.endpoint,
      auth: "oauth",
      secret: clientSecret,
      oauth: {
        clientId: "integration-client",
        authorizationUrl: `${upstream.origin}/authorize`,
        tokenUrl: `${upstream.origin}/token`,
        scopes: ["records.read"],
      },
    });
    const wrongAuthorization = await authorization(owner.request, connection.id);
    const wrongUser = await callback(member.request, wrongAuthorization, "owner-code");
    expect(wrongUser.status()).toBe(callbackFailureStatus(wrongAuthorization));
    expect(upstream.tokenRequests).toHaveLength(0);
    const ownerAuthorization = await authorization(owner.request, connection.id);
    const pending = managedStorage(owner.organizationId, connection.id);
    expect(pending.states.length).toBeGreaterThan(0);
    expect(JSON.stringify(pending)).not.toContain(ownerAuthorization.searchParams.get("state")!);

    const ownerCallback = await callback(owner.request, ownerAuthorization, "owner-code");
    expect(ownerCallback.ok(), await ownerCallback.text()).toBe(true);
    expect(upstream.tokenRequests).toHaveLength(1);
    const exchange = upstream.tokenRequests[0]!;
    expect(exchange.get("client_secret")).toBe(clientSecret);
    expect(exchange.get("resource")).toBe(upstream.endpoint);
    expect(createHash("sha256").update(exchange.get("code_verifier")!).digest("base64url")).toBe(
      ownerAuthorization.searchParams.get("code_challenge"),
    );
    expect((await callback(owner.request, ownerAuthorization, "owner-code")).status()).toBe(
      callbackFailureStatus(ownerAuthorization),
    );
    expect(
      upstream.tokenRequests,
      "A replayed callback cannot exchange the code again",
    ).toHaveLength(1);

    expect(
      (await connections(member.request)).connections.find((row) => row.id === connection.id),
    ).toMatchObject({ connected: false });
    const memberAuthorization = await authorization(member.request, connection.id);
    const memberCallback = await callback(member.request, memberAuthorization, "member-code");
    expect(memberCallback.ok(), await memberCallback.text()).toBe(true);
    const stored = managedStorage(owner.organizationId, connection.id);
    expect(stored.grants).toHaveLength(2);
    expect(new Set(stored.grants.map((grant) => grant.userId)).size).toBe(2);
    for (const grant of stored.grants) {
      expect(grant.encryptedGrant).toEqual(expect.any(String));
    }
    const snapshots = [stored, await connections(owner.request), await connections(member.request)];
    for (const snapshot of snapshots) {
      const serialized = JSON.stringify(snapshot);
      for (const secret of [clientSecret, refresh, ...tokens.values()])
        expect(serialized).not.toContain(secret);
    }

    const ownerTurn = await runningTurn(owner.request, owner.organizationId);
    const memberTurn = await runningTurn(member.request, member.organizationId);
    for (const [account, turn] of [
      [owner, ownerTurn],
      [member, memberTurn],
    ] as const) {
      expect(
        (
          await mutation(account.request, connection.id, "assign", {
            agentId: turn.context.agentId,
            enabled: true,
          })
        ).ok(),
      ).toBe(true);
      const result = await dispatch(account.request, turn.context, "call", {
        connectionId: connection.id,
        tool: "read_record",
        arguments: { query: "my record" },
      });
      expect(result.ok(), await result.text()).toBe(true);
    }
    expect(upstream.calls().map((call) => call.headers.authorization)).toEqual([
      `Bearer ${tokens.get("owner-code")}`,
      `Bearer ${tokens.get("member-code")}`,
    ]);
    const disconnected = await mutation(member.request, connection.id, "disconnect");
    expect(disconnected.ok(), await disconnected.text()).toBe(true);
    const callsBefore = upstream.requests.length;
    const denied = await dispatch(member.request, memberTurn.context, "call", {
      connectionId: connection.id,
      tool: "read_record",
      arguments: { query: "must not use owner grant" },
    });
    expect(denied.status()).toBe(404);
    expect(upstream.requests).toHaveLength(callsBefore);
    expect(
      (await connections(owner.request)).connections.find((row) => row.id === connection.id),
    ).toMatchObject({ connected: true });
  } finally {
    await upstream.close();
  }
});
