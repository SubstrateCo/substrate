import { Mailpit } from "../../../../server/integration/test-support/mailpit";
import { signIn, signUp, verifyEmail } from "../../test-support/auth";
import { conversation, conversationButton, post, test, visit } from "../../test-support/fixtures";
import { protocolRequest } from "../../test-support/protocol-request";
import { expect, type Page } from "@playwright/test";

async function chooseOrganization(page: Page, name: string) {
  await page.getByRole("combobox", { name: "Your workspace", exact: true }).click();
  await page.getByRole("option", { name, exact: true }).click();
}

test("a new partner sees no channel content until the host shares the channel and adds them", async ({
  actors,
  client,
  page,
  request,
}) => {
  test.setTimeout(30_000);
  const c = await conversation(actors.sender);
  const history = `Before partner approval ${c.id}`;
  await post(actors.sender, "messaging/messages", { conversationId: c.id, body: history });
  const sender = await client(actors.sender);
  await visit(sender, undefined, "/settings/organization/sharing");
  await sender.page.getByRole("button", { name: "Connect organization", exact: true }).click();
  const email = `new-partner-${crypto.randomUUID()}@example.test`;
  await sender.page.getByLabel("Partner email", { exact: true }).fill(email);
  await sender.page
    .getByRole("button", { name: "Send connection invitation", exact: true })
    .click();
  const link = await new Mailpit(request).link(
    email,
    `Collaborate with ${actors.sender.organizationName} on Substrate`,
    "/desktop/open",
  );
  await page.goto(link);
  await page.getByRole("link", { name: "Continue in browser", exact: true }).click();
  await page.getByRole("link", { name: "Create account", exact: true }).click();
  const password = `Partner-${crypto.randomUUID()}!`;
  await signUp(page, email, password, "New partner");
  await verifyEmail(page, request, email);
  await signIn(page, email, password);
  await expect(page).toHaveURL(/\/accept-sharing\//);
  const invitationId = new URL(page.url()).pathname.split("/").at(-1)!;
  const invitationCheck = await protocolRequest(page.request).get(
    "/api/v1/messaging/sharing/invitation",
    {
      params: { invitationId },
    },
  );
  expect(invitationCheck.ok(), await invitationCheck.text()).toBe(true);
  await expect(page.getByText(history, { exact: true })).toHaveCount(0);
  await page.getByRole("link", { name: "Create a workspace", exact: true }).click();
  const name = `Partner ${crypto.randomUUID()}`;
  await page.getByLabel("Workspace name", { exact: true }).fill(name);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByLabel("Workspace slug", { exact: true }).fill(`partner-${crypto.randomUUID()}`);
  await page.getByRole("button", { name: "Create workspace", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Connection invitation", exact: true }),
  ).toBeVisible();
  await chooseOrganization(page, name);
  await page.getByRole("button", { name: "Connect organizations", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Your workspace is ready", exact: true }),
  ).toBeVisible();
  const session = await page.request.get("/api/auth/get-session");
  const organizationId = (await session.json()).session.activeOrganizationId;
  expect(organizationId).not.toBe(actors.sender.organizationId);
  await expect(page.getByRole("link", { name: "Open Substrate", exact: true })).toHaveAttribute(
    "href",
    `substrate-dev://open/messages?workspaceId=${organizationId}`,
  );
  const memberships = await page.request.get("/api/auth/organization/list");
  expect((await memberships.json()).map((org: { id: string }) => org.id)).toEqual([organizationId]);
  const beforeShare = await protocolRequest(page.request).get("/api/v1/messaging/messages", {
    params: { organizationId, conversationId: c.id },
  });
  expect(beforeShare.status()).toBe(404);
  await visit(sender, c.id);
  await sender.page.getByRole("button", { name: "Conversation actions", exact: true }).click();
  await sender.page.getByRole("menuitem", { name: "Share with organization", exact: true }).click();
  const sharing = sender.page.getByRole("dialog", { name: `Share ${c.name}`, exact: true });
  await sharing.getByRole("combobox", { name: "Organization", exact: true }).click();
  await sender.page.getByRole("option", { name, exact: true }).click();
  await sharing.getByRole("button", { name: "Share", exact: true }).click();
  await expect(sharing.getByRole("button", { name: "Stop sharing", exact: true })).toBeVisible();
  const added = await actors.sender.request.post("/api/v1/messaging/members", {
    data: { organizationId: actors.sender.organizationId, conversationId: c.id, emails: [email] },
  });
  expect(added.ok(), await added.text()).toBe(true);
  const messages = await protocolRequest(page.request).get("/api/v1/messaging/messages", {
    params: { organizationId, conversationId: c.id },
  });
  expect((await messages.json()).data).toEqual(
    expect.arrayContaining([expect.objectContaining({ body: history })]),
  );
  await page.goto(`/messages?workspaceId=${organizationId}&conversationId=${c.id}`);
  await page.getByRole("button", { name: "Organizations", exact: true }).click();
  const organizations = page.getByRole("dialog", {
    name: "Organizations in this channel",
    exact: true,
  });
  await expect(organizations.getByText(name, { exact: true })).toBeVisible();
  await expect(
    organizations.getByText(actors.sender.organizationName, { exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Members, 2 members", exact: true }).click();
  const members = page.getByRole("dialog", { name: "Members", exact: true });
  await expect(members.getByText(`${name} · Your organization`, { exact: true })).toBeVisible();
  await expect(
    members
      .getByText(actors.sender.organizationName, { exact: true })
      .and(members.getByRole("listitem")),
  ).toBeVisible();
  await expect(
    members.getByText(actors.sender.name, { exact: true }).and(members.locator("span")),
  ).toBeVisible();
  await expect(members.getByText("New partner", { exact: true })).toBeVisible();
});

test("an ordinary member’s connection request waits for an admin, and approval grants no channel access", async ({
  account,
  actors,
  client,
}) => {
  const c = await conversation(account);
  const invitation = await post<{ id: string }>(account, "connections/invite", {
    email: actors.member.email,
  });
  const [recipient, approver] = await Promise.all([client(actors.member), client(actors.sender)]);
  await recipient.page.goto(`/accept-sharing/${invitation.id}`);
  await chooseOrganization(recipient.page, actors.sender.organizationName);
  await recipient.page.getByRole("button", { name: "Connect organizations", exact: true }).click();
  await expect(
    recipient.page.getByRole("status").filter({ hasText: "Approval requested" }),
  ).toBeVisible();
  await visit(approver, undefined, "/settings/organization/sharing", {
    collaborationTab: "invitations",
  });
  await approver.page
    .getByRole("link", { name: `Review ${account.organizationName}`, exact: true })
    .and(approver.page.locator(`a[href="/accept-sharing/${invitation.id}"]`))
    .click();
  await approver.page.getByRole("button", { name: "Connect organizations", exact: true }).click();
  await expect(
    approver.page.getByRole("heading", { name: "Your workspace is ready", exact: true }),
  ).toBeVisible();
  const adminRead = await protocolRequest(approver.page.request).get("/api/v1/messaging/messages", {
    params: { organizationId: actors.sender.organizationId, conversationId: c.id },
  });
  expect(adminRead.status()).toBe(404);
});

test("stopping sharing clears a partner’s open messages without a reload", async ({
  account,
  partnerAccount,
  client,
}) => {
  const c = await conversation(account, [], [partnerAccount]);
  const body = `Remove cached partner content ${c.id}`;
  await post(account, "messaging/messages", { conversationId: c.id, body });
  const [sender, partner] = await Promise.all([client(account), client(partnerAccount)]);
  await Promise.all([visit(sender, c.id), visit(partner, c.id)]);
  await expect(partner.page.getByText(body, { exact: true })).toBeVisible();
  await sender.page.getByRole("button", { name: "Conversation actions", exact: true }).click();
  await sender.page.getByRole("menuitem", { name: "Share with organization", exact: true }).click();
  const sharing = sender.page.getByRole("dialog", { name: `Share ${c.name}`, exact: true });
  await sharing.getByRole("button", { name: "Stop sharing", exact: true }).click();
  await sender.page
    .getByRole("dialog", {
      name: `Stop sharing with ${partnerAccount.organizationName}?`,
      exact: true,
    })
    .getByRole("button", { name: "Stop sharing", exact: true })
    .click();
  await expect(sharing.getByRole("button", { name: "Stop sharing", exact: true })).toHaveCount(0);
  await expect(partner.page.getByText(body, { exact: true })).toHaveCount(0);
  await expect(conversationButton(partner.page, c.name)).toHaveCount(0);
  const messages = await protocolRequest(partner.page.request).get("/api/v1/messaging/messages", {
    params: { organizationId: partnerAccount.organizationId, conversationId: c.id },
  });
  expect(messages.status()).toBe(404);
});

test("a global disconnect removes a partner member’s open channel without a reload", async ({
  account,
  actors,
  client,
}) => {
  const c = await conversation(account, [], [actors.sender]);
  const added = await account.request.post("/api/v1/messaging/members", {
    data: {
      organizationId: account.organizationId,
      conversationId: c.id,
      emails: [actors.member.email],
    },
  });
  expect(added.ok(), await added.text()).toBe(true);
  const body = `Visible before disconnect ${c.id}`;
  await post(account, "messaging/messages", { conversationId: c.id, body });
  const member = await client(actors.member);
  await visit(member, c.id);
  await expect(member.page.getByText(body, { exact: true })).toBeVisible();
  const host = await client(account);
  await visit(host, undefined, "/settings/organization/sharing");
  const connections = host.page.getByRole("table", {
    name: "Connected organizations",
    exact: true,
  });
  await connections
    .getByRole("button", { name: `Disconnect ${actors.sender.organizationName}`, exact: true })
    .click();
  await host.page.getByRole("button", { name: "Disconnect organization", exact: true }).click();
  await expect(connections.getByText("Disconnected", { exact: true })).toBeVisible();
  await expect(member.page.getByText(body, { exact: true })).toHaveCount(0);
  expect(
    (
      await actors.member.request.get("/api/v1/messaging/messages", {
        params: { organizationId: actors.member.organizationId, conversationId: c.id },
      })
    ).status(),
  ).toBe(404);
});
