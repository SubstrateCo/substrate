import { concurrently } from "../test-support/api";
import { appOrigin } from "../test-support/environment";
import { test } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("global connections enforce admin, origin, membership, and channel-sharing boundaries", async ({
  actors,
  workspace,
  request,
}) => {
  const [host, member] = await workspace(actors.owner, actors.member);
  const partner = actors.recipient;
  const data = { organizationId: host.organizationId, email: partner.email };
  await concurrently(
    async () =>
      expect(
        (
          await request.get("/api/v1/connections", {
            params: { organizationId: host.organizationId },
          })
        ).status(),
      ).toBe(401),
    async () =>
      expect(
        (
          await member.request.post("/api/v1/connections/invite", {
            headers: { origin: appOrigin },
            data,
          })
        ).status(),
      ).toBe(404),
    async () =>
      expect(
        (
          await partner.request.get("/api/v1/connections", {
            params: { organizationId: host.organizationId },
          })
        ).status(),
      ).toBe(403),
    async () =>
      expect(
        (
          await host.request.post("/api/v1/connections/invite", {
            headers: { origin: "https://evil.example" },
            data,
          })
        ).status(),
      ).toBe(403),
  );
  const sent = await host.request.post("/api/v1/connections/invite", {
    headers: { origin: appOrigin },
    data,
  });
  expect(sent.ok(), await sent.text()).toBe(true);
  const invitation: { data: { id: string } } = await sent.json();
  const accepted = await partner.request.post("/api/v1/messaging/sharing/accept", {
    headers: { origin: appOrigin },
    data: {
      invitationId: invitation.data.id,
      organizationId: partner.organizationId,
      shareHistory: true,
    },
  });
  expect(accepted.ok(), await accepted.text()).toBe(true);
  const channelResponse = await host.request.post("/api/v1/messaging/conversations", {
    headers: { origin: appOrigin },
    data: {
      organizationId: host.organizationId,
      kind: "channel",
      name: "Explicit sharing",
      private: true,
    },
  });
  const channel: { data: { id: string } } = await channelResponse.json();
  const params = { organizationId: partner.organizationId, conversationId: channel.data.id };
  expect((await partner.request.get("/api/v1/messaging/messages", { params })).status()).toBe(404);
  const share = await host.request.post("/api/v1/messaging/sharing/organization", {
    headers: { origin: appOrigin },
    data: {
      organizationId: host.organizationId,
      conversationId: channel.data.id,
      partnerOrganizationId: partner.organizationId,
      shareHistory: true,
    },
  });
  expect(share.ok(), await share.text()).toBe(true);
  const shared: { data: { id: string } } = await share.json();
  expect(
    (
      await partner.request.post("/api/v1/messaging/sharing/accept", {
        headers: { origin: appOrigin },
        data: {
          invitationId: shared.data.id,
          organizationId: partner.organizationId,
          shareHistory: true,
        },
      })
    ).ok(),
  ).toBe(true);
  expect((await partner.request.get("/api/v1/messaging/messages", { params })).ok()).toBe(true);
  const list = await host.request.get("/api/v1/connections", {
    params: { organizationId: host.organizationId },
  });
  const connections: { data: { connections: { id: string }[] } } = await list.json();
  const disconnect = {
    organizationId: host.organizationId,
    connectionId: connections.data.connections[0]!.id,
  };
  expect(
    (
      await member.request.post("/api/v1/connections/disconnect", {
        headers: { origin: appOrigin },
        data: disconnect,
      })
    ).status(),
  ).toBe(404);
  expect(
    (
      await host.request.post("/api/v1/connections/disconnect", {
        headers: { origin: appOrigin },
        data: disconnect,
      })
    ).ok(),
  ).toBe(true);
  expect((await partner.request.get("/api/v1/messaging/messages", { params })).status()).toBe(404);
});
