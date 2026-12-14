import { Mailpit } from "../../../server/integration/test-support/mailpit";
import { provisionWorkspaceSession } from "../../../server/integration/test-support/organizations";
import { conversation, conversationButton, post, test, visit } from "../test-support/fixtures";
import { protocolRequest } from "../test-support/protocol-request";
import { searches } from "../test-support/search";
import { project } from "../test-support/tasks";
import { expect } from "@playwright/test";

test("an old-workspace request during a switch cannot send the selected workspace back to the picker", async ({
  account,
  client,
}) => {
  const firstId = account.organizationId;
  const name = `Second ${crypto.randomUUID()}`;
  const second = await provisionWorkspaceSession(
    account.request,
    name,
    `second-${crypto.randomUUID()}`,
  );
  const activated = await account.request.post("/api/auth/organization/set-active", {
    data: { organizationId: firstId },
  });
  expect(activated.ok()).toBe(true);
  account.state = await account.request.storageState();
  const user = await client(account);
  await user.page.goto("/messages");
  await expect(
    user.page.getByRole("button", {
      name: `Switch workspace, current: ${account.name}`,
      exact: true,
    }),
  ).toBeVisible();
  const oldCookie = (await user.page.context().cookies())
    .map(({ name, value }) => `${name}=${value}`)
    .join("; ");
  let overlappingRequest = false;
  await user.page.route("**/api/auth/organization/set-active", async (route) => {
    const response = await route.fetch();
    expect(response.ok()).toBe(true);
    // The old document can still send a request before the switch response reaches it.
    const overlapping = await protocolRequest(user.page.request).get(
      "/api/v1/organizations/current",
      {
        headers: { cookie: oldCookie },
        params: { organizationId: firstId },
      },
    );
    expect(overlapping.ok()).toBe(true);
    overlappingRequest = true;
    await route.fulfill({ response });
  });
  await user.page
    .getByRole("button", { name: `Switch workspace, current: ${account.name}`, exact: true })
    .click();
  await user.page.getByRole("menuitem", { name, exact: true }).click();
  await expect(
    user.page.getByRole("button", { name: `Switch workspace, current: ${name}`, exact: true }),
  ).toBeVisible();
  expect(overlappingRequest).toBe(true);
  await expect(user.page).toHaveURL(new RegExp(`/messages\\?workspaceId=${second.id}$`));
});

test("switching workspaces clears private messages, reconnects in the selected organization, and asks before a draft is lost", async ({
  account,
  client,
}) => {
  const firstId = account.organizationId;
  const firstName = account.name;
  const first = await conversation(account);
  const privateBody = `First workspace only ${first.id}`;
  await post(account, "messaging/messages", { conversationId: first.id, body: privateBody });
  const name = `Second ${crypto.randomUUID()}`;
  const second = await provisionWorkspaceSession(
    account.request,
    name,
    `second-${crypto.randomUUID()}`,
  );
  account.organizationId = second.id;
  const secondChannel = await conversation(account);
  const secondBody = `Second workspace only ${secondChannel.id}`;
  await post(account, "messaging/messages", { conversationId: secondChannel.id, body: secondBody });
  const activated = await account.request.post("/api/auth/organization/set-active", {
    data: { organizationId: firstId },
  });
  expect(activated.ok()).toBe(true);
  account.organizationId = firstId;
  account.state = await account.request.storageState();
  const user = await client(account);
  const activeOrganizationId = async () =>
    (await (await user.page.request.get("/api/auth/get-session")).json()).session
      .activeOrganizationId;
  await visit(user, first.id);
  await expect(user.page.getByText(privateBody, { exact: true })).toBeVisible();
  const readyBefore = user.events.length;
  const reconnect = user.page.waitForEvent("websocket", {
    predicate: (socket) => new URL(socket.url()).searchParams.get("organizationId") === second.id,
  });
  const requests = searches(user.page);
  await user.page.getByRole("button", { name: "Search", exact: true }).click();
  await user.page
    .getByRole("combobox", { name: "Search workspace", exact: true })
    .fill("discard on workspace switch");
  await user.page.keyboard.press("Escape");
  await user.page
    .getByRole("button", { name: `Switch workspace, current: ${firstName}`, exact: true })
    .click();
  await user.page.getByRole("menuitem", { name, exact: true }).click();
  await reconnect;
  await expect
    .poll(() => {
      const url = new URL(user.page.url());
      return [url.pathname, url.searchParams.get("workspaceId")];
    })
    .toEqual(["/messages", second.id]);
  expect(new URL(user.page.url()).searchParams.get("conversationId")).not.toBe(first.id);
  await expect(user.page.getByText(privateBody, { exact: true })).toHaveCount(0);
  await expect(conversationButton(user.page, first.name)).toHaveCount(0);
  await user.waitForEvent(
    readyBefore,
    (event) => event.type === "ready",
    "The WebSocket completes a new ready handshake in the selected organization",
  );
  expect(await activeOrganizationId()).toBe(second.id);
  await user.page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(
    user.page.getByRole("combobox", { name: "Search workspace", exact: true }),
  ).toBeEmpty();
  expect(
    requests.some(
      (request) =>
        request.query === "discard on workspace switch" && request.organizationId === second.id,
    ),
  ).toBe(false);
  await user.page.keyboard.press("Escape");
  await user.page.getByRole("link", { name: "Messages", exact: true }).click();
  await conversationButton(user.page, secondChannel.name).click();
  await expect(user.page.getByText(secondBody, { exact: true })).toBeVisible();
  await expect(conversationButton(user.page, first.name)).toHaveCount(0);
  await user.page.reload();
  await expect(user.page.getByText(secondBody, { exact: true })).toBeVisible();

  await user.page
    .getByRole("button", { name: `Signed in as ${account.name}`, exact: true })
    .click();
  await user.page.getByRole("link", { name: "User settings", exact: true }).click();
  await expect(user.page).toHaveURL(/\/settings\/user\/?$/);
  const fullName = user.page.getByLabel("Full name", { exact: true });
  await expect(fullName).toHaveValue(account.name);
  await user.page.getByLabel("Full name", { exact: true }).fill("Unsaved profile name");
  const switchBack = async () => {
    await user.page
      .getByRole("button", { name: `Switch workspace, current: ${name}`, exact: true })
      .click();
    await user.page.getByRole("menuitem", { name: firstName, exact: true }).click();
  };
  await switchBack();
  const dialog = user.page.getByRole("dialog", { name: "Discard unsaved drafts?" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Keep drafts" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(user.page.getByLabel("Full name", { exact: true })).toHaveValue(
    "Unsaved profile name",
  );
  expect(await activeOrganizationId()).toBe(second.id);

  await switchBack();
  const readyBeforeReturn = user.events.length;
  await dialog.getByRole("button", { name: "Discard drafts and continue" }).click();
  await expect.poll(activeOrganizationId).toBe(firstId);
  // The switch loads a new document; the test ends once it has opened the first workspace.
  await expect(
    user.page.getByRole("button", { name: `Switch workspace, current: ${firstName}`, exact: true }),
  ).toBeVisible();
  await user.waitForEvent(
    readyBeforeReturn,
    (event) => event.type === "ready",
    "The WebSocket completes a new ready handshake in the first organization",
  );
});

test("an owner invites a teammate, who accepts without receiving project access or owner controls", async ({
  account,
  actors,
  client,
}) => {
  const [owner, invitee] = await Promise.all([client(actors.sender), client(account)]);
  const privateProject = await project(actors.sender);
  await visit(owner, undefined, "/settings/organization/invitations");
  await owner.page.getByRole("button", { name: "Send invitation", exact: true }).click();
  await expect(owner.page.getByText("Enter an email address to invite.")).toBeVisible();
  await owner.page.getByLabel("Email", { exact: true }).fill(account.email);
  await owner.page.getByRole("combobox", { name: "Role" }).click();
  await owner.page.getByRole("option", { name: "Owner", exact: true }).click();
  const invitations = async () => {
    const response = await owner.page.request.get("/api/auth/organization/list-invitations", {
      params: { organizationId: actors.sender.organizationId },
    });
    expect(response.ok()).toBe(true);
    return response.json();
  };
  const before = await invitations();
  await owner.page.getByRole("button", { name: "Send invitation", exact: true }).click();
  await owner.page
    .getByRole("dialog", { name: "Invite an owner?" })
    .getByRole("button", { name: "Cancel", exact: true })
    .click();
  expect(await invitations()).toEqual(before);
  await owner.page.getByRole("combobox", { name: "Role" }).click();
  await owner.page.getByRole("option", { name: "Member", exact: true }).click();
  await owner.page.getByLabel("Email", { exact: true }).fill(account.email);
  await owner.page.getByRole("button", { name: "Send invitation", exact: true }).click();
  const link = await new Mailpit(account.request).link(
    account.email,
    `Join ${actors.sender.organizationName} on Substrate`,
    "/accept-invitation/",
  );
  await invitee.page.goto(link);
  await expect(
    invitee.page.getByText(`Invited email: ${account.email}`, { exact: true }),
  ).toBeVisible();
  await invitee.page.getByRole("button", { name: "Accept invitation", exact: true }).click();
  await expect(
    invitee.page.getByRole("heading", { name: "Your workspace is ready", exact: true }),
  ).toBeVisible();
  await invitee.page.goto("/messages");
  await expect(
    invitee.page.getByRole("button", {
      name: `Switch workspace, current: ${actors.sender.organizationName}`,
      exact: true,
    }),
  ).toBeVisible();
  await invitee.page
    .getByRole("button", { name: `Signed in as ${account.name}`, exact: true })
    .click();
  await invitee.page.getByRole("link", { name: "Organization settings", exact: true }).click();
  await expect(invitee.page).toHaveURL(/\/settings\/organization\/apps$/);
  await expect(invitee.page.getByRole("heading", { name: "Apps", exact: true })).toBeVisible();
  const settings = invitee.page.getByRole("navigation", { name: "Settings sections", exact: true });
  await expect(settings.getByRole("link", { name: "Apps", exact: true })).toBeVisible();
  await expect(
    settings.getByRole("link", {
      name: /^(General|Members|Invitations|Conversations|External collaboration)$/,
    }),
  ).toHaveCount(0);
  await invitee.page.getByRole("link", { name: "Tasks", exact: true }).click();
  await expect(
    invitee.page.getByRole("heading", { name: "No projects yet", exact: true }),
  ).toBeVisible();
  await invitee.page.goto(
    `/tasks?workspaceId=${actors.sender.organizationId}&projectId=${privateProject.entityId}`,
  );
  await expect(
    invitee.page.getByRole("heading", { name: "Project unavailable", exact: true }),
  ).toBeVisible();
  await expect(invitee.page.getByText(privateProject.name, { exact: true })).toHaveCount(0);
});
