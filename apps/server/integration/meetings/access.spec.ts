import type {
  connectionInviteInput,
  connectionDisconnectInput,
} from "@substrate/contracts/connections";
import type {
  conversationInput,
  conversationTargetInput,
} from "@substrate/contracts/messaging/input";
import type {
  sharingAcceptInput,
  sharingOrganizationInput,
} from "@substrate/contracts/messaging/sharing";

import { appOrigin } from "../test-support/environment";
import { test, type Actor } from "../test-support/fixtures";
import { expect } from "@playwright/test";
import type { z } from "zod";

type RequestData =
  | Omit<z.input<typeof conversationInput>, "organizationId">
  | Omit<z.input<typeof conversationTargetInput>, "organizationId">
  | Omit<z.input<typeof connectionInviteInput>, "organizationId">
  | Omit<z.input<typeof connectionDisconnectInput>, "organizationId">
  | Omit<z.input<typeof sharingAcceptInput>, "organizationId">
  | Omit<z.input<typeof sharingOrganizationInput>, "organizationId">;

async function post<T>(actor: Actor, path: string, data: RequestData) {
  const response = await actor.request.post(`/api/v1/${path}`, {
    headers: { origin: appOrigin },
    data: { organizationId: actor.organizationId, ...data },
  });
  expect(response.ok(), await response.text()).toBe(true);
  const body: { data: T } = await response.json();
  return body.data;
}

test("meeting access requires channel consent as well as a global connection", async ({
  actors,
  workspace,
  request,
}) => {
  const [host, member] = await workspace(actors.owner, actors.member);
  const partner = actors.recipient;
  const channel = await post<{ id: string }>(host, "messaging/conversations", {
    kind: "channel",
    name: "Partner review",
    private: true,
  });
  const target = { organizationId: host.organizationId, conversationId: channel.id };
  const partnerTarget = { ...target, organizationId: partner.organizationId };
  const snapshot = (actor: Actor, params = partnerTarget) =>
    actor.request.get("/api/v1/meetings/snapshot", { params });

  expect((await request.get("/api/v1/meetings/snapshot", { params: target })).status()).toBe(401);
  expect((await snapshot(member, target)).status()).toBe(404);
  expect((await snapshot(partner, target)).status()).toBe(403);

  const connect = async () => {
    const invitation = await post<{ id: string }>(host, "connections/invite", {
      email: partner.email,
    });
    await post(partner, "messaging/sharing/accept", { invitationId: invitation.id });
  };
  await connect();
  expect((await snapshot(partner)).status()).toBe(404);
  await post(host, "messaging/sharing/organization", {
    conversationId: channel.id,
    partnerOrganizationId: partner.organizationId,
  });
  expect((await snapshot(partner)).status(), "A private channel needs the partner added").toBe(404);
  await post(host, "messaging/members", { conversationId: channel.id, emails: [partner.email] });
  const allowed = await snapshot(partner);
  expect(allowed.ok(), await allowed.text()).toBe(true);
  const body: { data: { conversationId: string; call: unknown } } = await allowed.json();
  expect(body.data.conversationId).toBe(channel.id);
  expect(body.data.call).toBeNull();

  const listed = await host.request.get("/api/v1/connections", {
    params: { organizationId: host.organizationId },
  });
  expect(listed.ok()).toBe(true);
  const connections: {
    data: { connections: { id: string; partnerOrganizationId: string }[] };
  } = await listed.json();
  const connection = connections.data.connections.find(
    (item) => item.partnerOrganizationId === partner.organizationId,
  );
  expect(connection).toBeDefined();
  await post(host, "connections/disconnect", { connectionId: connection!.id });
  expect((await snapshot(partner)).status()).toBe(404);
  await connect();
  expect((await snapshot(partner)).status()).toBe(404);
});

test("call summaries require a signed-in member of the requested workspace", async ({
  actors,
  request,
}) => {
  const owner = actors.owner;
  const params = { organizationId: owner.organizationId };
  expect((await request.get("/api/v1/meetings/summaries", { params })).status()).toBe(401);
  expect(
    (await actors.recipient.request.get("/api/v1/meetings/summaries", { params })).status(),
  ).toBe(403);
  const allowed = await owner.request.get("/api/v1/meetings/summaries", { params });
  expect(allowed.ok(), await allowed.text()).toBe(true);
  expect(await allowed.json()).toEqual({ success: true, data: [] });
});
