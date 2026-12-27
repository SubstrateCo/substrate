import { concurrently } from "../test-support/api";
import { appOrigin } from "../test-support/environment";
import { test, type Actor } from "../test-support/fixtures";
import { connectOrganizations, sharePartnerChannel } from "../test-support/sharing";
import { expect } from "@playwright/test";

const origin = appOrigin;

async function createChannel(host: Actor, isPrivate = true) {
  const response = await host.request.post("/api/v1/messaging/conversations", {
    headers: { origin },
    data: {
      organizationId: host.organizationId,
      kind: "channel",
      name: `Partner ${crypto.randomUUID()}`,
      private: isPrivate,
    },
  });
  expect(response.ok()).toBe(true);
  const result: { data: { id: string; name: string } } = await response.json();
  return result.data;
}

test("connection invitation metadata is authenticated, email-bound, and cannot choose another organization", async ({
  actors: { owner: host, recipient: partner, outsider: stranger },
  request,
}) => {
  const sent = await host.request.post("/api/v1/connections/invite", {
    headers: { origin },
    data: { organizationId: host.organizationId, email: partner.email },
  });
  expect(sent.status(), await sent.text()).toBe(200);
  const invitation: { id: string } = (await sent.json()).data;
  const params = { invitationId: invitation.id };
  await concurrently(
    async () =>
      expect((await request.get("/api/v1/messaging/sharing/invitation", { params })).status()).toBe(
        401,
      ),
    async () =>
      expect(
        (await stranger.request.get("/api/v1/messaging/sharing/invitation", { params })).status(),
      ).toBe(404),
    async () =>
      expect(
        (await partner.request.get("/api/v1/messaging/sharing/invitation", { params })).ok(),
      ).toBe(true),
  );
  const forged = await partner.request.post("/api/v1/messaging/sharing/accept", {
    headers: { origin },
    data: { invitationId: invitation.id, organizationId: stranger.organizationId },
  });
  expect(forged.status()).toBe(404);
});

test("organization disclosure follows channel access and the session's workspace", async ({
  actors: { owner: host, recipient: partner, outsider: stranger },
}) => {
  const channel = await createChannel(host);
  const organizations = async (actor: Actor) => {
    const response = await actor.request.get("/api/v1/messaging/conversations", {
      params: { organizationId: actor.organizationId },
    });
    expect(response.ok()).toBe(true);
    const result: {
      data: {
        id: string;
        organizations: { id: string; name: string; host: boolean; own: boolean }[];
      }[];
    } = await response.json();
    return result.data.find((row) => row.id === channel.id)?.organizations;
  };
  await connectOrganizations(host, partner);
  expect((await organizations(host))!.map((org) => org.id)).toEqual([host.organizationId]);
  await sharePartnerChannel(host, partner, channel.id);
  const disclosed = (await organizations(partner))!;
  expect(disclosed.map((org) => org.id).sort()).toEqual(
    [host.organizationId, partner.organizationId].sort(),
  );
  expect(await organizations(stranger), "An unrelated workspace learns nothing").toBeUndefined();
  expect(disclosed.find((org) => org.id === host.organizationId)).toMatchObject({
    host: true,
    own: false,
    name: expect.any(String),
  });
  const forged = await partner.request.get("/api/v1/messaging/conversations", {
    params: { organizationId: host.organizationId },
  });
  expect(forged.status()).toBe(403);
});

test("sharing requires a trusted origin, the channel owner, and a connected organization", async ({
  actors: { owner: host, member, recipient: partner, outsider: stranger },
}) => {
  const channel = await createChannel(host);
  await connectOrganizations(host, partner);
  const share = (actor: Actor, partnerOrganizationId: string, headers = { origin }) =>
    actor.request.post("/api/v1/messaging/sharing/organization", {
      headers,
      data: {
        organizationId: actor.organizationId,
        conversationId: channel.id,
        partnerOrganizationId,
      },
    });
  await concurrently(
    async () =>
      expect(
        (await share(host, partner.organizationId, { origin: "https://evil.example" })).status(),
      ).toBe(403),
    async () => expect((await share(member, partner.organizationId)).status()).toBe(404),
    async () => expect((await share(host, stranger.organizationId)).status()).toBe(404),
  );
  const details = await host.request.get("/api/v1/messaging/sharing/details", {
    params: { organizationId: host.organizationId, conversationId: channel.id },
  });
  expect((await details.json()).data.connections).toEqual([]);
});

test("a shared public channel opens to the partner workspace at once, and stopping sharing revokes reads, writes and search", async ({
  actors: { owner: host, recipient: partner },
}) => {
  const channel = await createChannel(host, false);
  const body = `Shared history ${crypto.randomUUID()}`;
  const sent = await host.request.post("/api/v1/messaging/messages", {
    headers: { origin },
    data: { organizationId: host.organizationId, conversationId: channel.id, body },
  });
  expect(sent.ok()).toBe(true);
  await connectOrganizations(host, partner);
  const share = await host.request.post("/api/v1/messaging/sharing/organization", {
    headers: { origin },
    data: {
      organizationId: host.organizationId,
      conversationId: channel.id,
      partnerOrganizationId: partner.organizationId,
    },
  });
  expect(share.ok()).toBe(true);
  const before = await partner.request.get("/api/v1/messaging/messages", {
    params: { organizationId: partner.organizationId, conversationId: channel.id },
  });
  expect(before.ok(), "No one on the partner side accepts anything").toBe(true);
  const search = () =>
    partner.request.post("/api/v1/context/search", {
      headers: { origin },
      data: { organizationId: partner.organizationId, query: body, kind: "message" },
    });
  expect((await (await search()).json()).data).toHaveLength(1);
  const removed = await host.request.post("/api/v1/messaging/sharing/disconnect", {
    headers: { origin },
    data: {
      organizationId: host.organizationId,
      conversationId: channel.id,
      partnerOrganizationId: partner.organizationId,
    },
  });
  expect(removed.ok()).toBe(true);
  await concurrently(
    async () =>
      expect(
        (
          await partner.request.get("/api/v1/messaging/messages", {
            params: { organizationId: partner.organizationId, conversationId: channel.id },
          })
        ).status(),
      ).toBe(404),
    async () =>
      expect(
        (
          await partner.request.post("/api/v1/messaging/messages", {
            headers: { origin },
            data: {
              organizationId: partner.organizationId,
              conversationId: channel.id,
              body: "blocked",
            },
          })
        ).status(),
      ).toBe(404),
  );
  // The host can still read history, including any write that slipped through.
  await concurrently(
    async () => {
      const history = await host.request.get("/api/v1/messaging/messages", {
        params: { organizationId: host.organizationId, conversationId: channel.id },
      });
      expect(history.ok()).toBe(true);
      expect((await history.json()).data.map((message: { body: string }) => message.body)).toEqual([
        body,
      ]);
    },
    async () => expect((await (await search()).json()).data).toEqual([]),
    async () => {
      const conversations = await partner.request.get("/api/v1/messaging/conversations", {
        params: { organizationId: partner.organizationId },
      });
      expect(
        (await conversations.json()).data.some((item: { id: string }) => item.id === channel.id),
      ).toBe(false);
    },
  );
});

type SharedConversationRow = {
  id: string;
  displayName: string | null;
  accessible: boolean;
  participantCount: number | null;
  partnerOrganizationName: string | null;
  status: string | null;
};
async function sharedConversations(actor: Actor) {
  const response = await actor.request.get("/api/v1/messaging/sharing/conversations", {
    params: { organizationId: actor.organizationId },
  });
  expect(response.ok()).toBe(true);
  const result: { data: SharedConversationRow[] } = await response.json();
  return new Map(result.data.map((row) => [row.id, row]));
}

test("the shared channel list shows partner organizations to admins of each side only", async ({
  actors: { owner: host, member, recipient: partner, outsider: stranger },
}) => {
  const [shared, internal] = await Promise.all([createChannel(host), createChannel(host)]);
  await connectOrganizations(host, partner);
  await sharePartnerChannel(host, partner, shared.id);
  const [hostRows, partnerRows, memberRows, strangerRows, forged] = await Promise.all([
    sharedConversations(host),
    sharedConversations(partner),
    sharedConversations(member),
    sharedConversations(stranger),
    partner.request.get("/api/v1/messaging/sharing/conversations", {
      params: { organizationId: host.organizationId },
    }),
  ]);
  expect(hostRows.get(shared.id)).toMatchObject({
    partnerOrganizationName: partner.name,
    status: "connected",
  });
  expect(hostRows.has(internal.id), "Unshared channels stay off the list").toBe(false);
  expect(partnerRows.get(shared.id)).toMatchObject({
    partnerOrganizationName: host.name,
    status: "connected",
  });
  expect(memberRows.has(shared.id)).toBe(false);
  expect(strangerRows.has(shared.id)).toBe(false);
  expect(forged.status()).toBe(403);
});

test("partner admins see a shared channel they cannot open without its name or participants", async ({
  actors: { owner: host, member, recipient, outsider },
  workspace,
}) => {
  const [partnerAdmin, partnerMember] = await workspace(recipient, outsider);
  const channel = await createChannel(host);
  const added = await host.request.post("/api/v1/messaging/members", {
    headers: { origin },
    data: {
      organizationId: host.organizationId,
      conversationId: channel.id,
      emails: [member.email],
    },
  });
  expect(added.ok(), await added.text()).toBe(true);
  await connectOrganizations(host, partnerAdmin);
  await sharePartnerChannel(host, partnerMember, channel.id);
  const hidden = (await sharedConversations(partnerAdmin)).get(channel.id);
  expect(hidden).toMatchObject({
    accessible: false,
    name: null,
    displayName: null,
    participantCount: null,
    partnerOrganizationName: host.name,
    status: "connected",
  });
  expect(JSON.stringify(hidden)).not.toContain(partnerMember.name);
  expect(JSON.stringify(hidden)).not.toContain(member.name);
  // Organization roles open no private channel: not even its name.
  expect(JSON.stringify(hidden)).not.toContain(channel.name);
  expect((await sharedConversations(host)).get(channel.id)).toMatchObject({
    accessible: true,
    displayName: channel.name,
  });
});
