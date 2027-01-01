import { createAgent } from "../test-support/agents/agent-work";
import {
  conversationButton,
  inviteMember,
  post,
  test,
  visit,
  type Actor,
} from "../test-support/fixtures";
import { requestsOf } from "../test-support/measurement/request-measurement";
import { project, selectProjectView } from "../test-support/tasks";
import { expect } from "@playwright/test";

// A new account stores the device's time zone once, on its first load. Store it before the
// measured load so the budgets do not include that one-time write and the attention read after it.
async function storeTimeZone(actor: Actor) {
  const response = await actor.request.patch("/api/v1/notifications/preferences", {
    data: { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone },
  });
  expect(response.ok()).toBe(true);
}

const shell = [
  "GET /api/auth/get-session",
  "GET /api/compatibility",
  "GET /api/v1/agent-work/needs-you",
  "GET /api/v1/attention",
  // The Calendar rail badge shows sync failures across apps.
  "GET /api/v1/calendar/settings",
  // The Inbox rail dot stays on while Inbox Zero has items.
  "GET /api/v1/inbox-zero",
  "GET /api/v1/meetings/rings/inbox",
  "GET /api/v1/messaging/unread",
  // It carries the app settings too.
  "GET /api/v1/organizations/current",
  "POST /api/v1/agents/list",
];

test("messaging stays within its request budget and reuses loaded data", async ({
  account,
  actors,
  client,
  freshSession,
}) => {
  test.setTimeout(60_000);
  // The shared worker actors gain agents in other specs, and a viewer with agents also reads
  // their statuses. A new account has none, so the budget does not depend on earlier tests.
  const sender = account;
  await storeTimeZone(sender);
  const joined = await freshSession(actors.member);
  const invitation = await inviteMember(sender, joined.email);
  const accepted = await joined.request.post("/api/auth/organization/accept-invitation", {
    data: { invitationId: invitation.id },
  });
  expect(accepted.ok()).toBe(true);
  const activated = await joined.request.post("/api/auth/organization/set-active", {
    data: { organizationId: sender.organizationId },
  });
  expect(activated.ok()).toBe(true);
  const member = { ...joined, organizationId: sender.organizationId };
  const channel = (name: string) =>
    post<{ id: string; name: string }>(sender, "messaging/conversations", {
      kind: "channel",
      name: `budget-${name}-${crypto.randomUUID().slice(0, 8)}`,
      private: false,
    });
  const open = await channel("open");
  const other = await channel("other");
  for (const channel of [open, other]) {
    await post(sender, "messaging/messages", { conversationId: channel.id, body: "From sender" });
    await post(member, "messaging/messages", { conversationId: channel.id, body: "From member" });
  }
  const window = await client(sender);
  const requests = requestsOf(window);

  await test.step("a cold load reads the shell and conversation, then refreshes unread state", async () => {
    await visit(window, open.id);
    await expect(window.page.getByText("From member", { exact: true })).toBeVisible();
    const cold = await requests.take("messaging-cold-load");
    const messageReads = cold.filter((path) => path === "GET /api/v1/messaging/messages");
    // The first unread message can reuse a fast latest-page response; otherwise it needs its own window.
    expect(messageReads.length).toBeGreaterThanOrEqual(1);
    expect(messageReads.length).toBeLessThanOrEqual(2);
    expect(cold.filter((path) => path !== "GET /api/v1/messaging/messages")).toEqual(
      [
        ...shell,
        "GET /api/v1/messaging/unread",
        "GET /api/v1/agent-work/conversations/:id/work",
        "GET /api/v1/connections",
        "GET /api/v1/meetings/snapshot",
        "GET /api/v1/meetings/summaries",
        "GET /api/v1/messaging/conversations",
        "GET /api/v1/messaging/sidebar/sections",
        "POST /api/v1/context/message-page",
        // The first read starts the viewing lease; one renewal follows when realtime becomes live.
        "POST /api/v1/messaging/read",
        "POST /api/v1/messaging/read",
      ].sort(),
    );
  });

  await test.step("another conversation reads only its own data", async () => {
    await conversationButton(window.page, other.name).click();
    await expect(window.page.getByRole("heading", { name: other.name, level: 1 })).toBeVisible();
    await expect(window.page.getByText("From member", { exact: true })).toBeVisible();
    expect(await requests.take("messaging-next-conversation")).toEqual([
      "GET /api/v1/agent-work/conversations/:id/work",
      "GET /api/v1/meetings/snapshot",
      // Keep the live latest page and open a separate window around the first unread message.
      "GET /api/v1/messaging/messages",
      "GET /api/v1/messaging/messages",
      "GET /api/v1/messaging/unread",
      "POST /api/v1/context/message-page",
      // The socket ends the previous lease; only the new conversation's read is sent.
      "POST /api/v1/messaging/read",
    ]);
  });

  await test.step("a loaded conversation is shown again without reading it", async () => {
    await conversationButton(window.page, open.name).click();
    await expect(window.page.getByRole("heading", { name: open.name, level: 1 })).toBeVisible();
    expect(await requests.take("messaging-cached-conversation")).toEqual([
      "POST /api/v1/messaging/read",
    ]);
  });

  await test.step("returning soon after a full read checks compatibility without business reads", async () => {
    await window.page.evaluate(() => globalThis.dispatchEvent(new Event("focus")));
    expect(await requests.take("messaging-focus")).toEqual(["GET /api/compatibility"]);
  });

  await test.step("a new message reads only the messages after the loaded ones", async () => {
    const body = `Incoming ${crypto.randomUUID()}`;
    await post(member, "messaging/messages", { conversationId: open.id, body });
    await expect(window.page.getByText(body, { exact: true })).toBeVisible();
    // The message arrives under the socket's viewing lease, so it is read without a request.
    expect(await requests.take("messaging-incoming-message")).toEqual([
      "GET /api/v1/messaging/messages?afterMessageId",
      "GET /api/v1/messaging/unread",
    ]);
  });

  await test.step("typing a mention loads the reference suggestions once", async () => {
    const composer = window.page.getByRole("textbox", { name: /^Message / });
    // Ordinary words send nothing; the @ trigger warms the suggestions.
    await composer.pressSequentially("Two words @");
    expect(await requests.take("messaging-typing")).toEqual(["POST /api/v1/context/search"]);
  });
});

test("choosing an existing agent DM reuses the conversation directory", async ({
  account,
  client,
}) => {
  const agent = await createAgent(account);
  const dm = await post<{ id: string }>(account, "messaging/conversations", {
    kind: "agent_dm",
    agentIds: [agent.id],
  });
  const channel = await post<{ id: string }>(account, "messaging/conversations", {
    kind: "channel",
    name: "start-here",
    private: false,
  });
  const user = await client(account);
  const { page } = user;
  const requests = requestsOf(user);
  await visit(user, channel.id);
  await page.getByRole("button", { name: "New message", exact: true }).click();
  const option = page.getByRole("option").filter({ hasText: agent.name });
  await expect(option).toBeVisible();
  await requests.take("agent-picker");
  await option.click();
  await expect(page).toHaveURL(new RegExp(`conversationId=${dm.id}`));
  await expect(
    page.getByRole("textbox", { name: `Start a new topic with ${agent.name}` }),
  ).toBeEditable();
  const reads = await requests.take("existing-agent-dm");
  expect(reads.filter((path) => path.endsWith("/messaging/conversations"))).toEqual([]);
});

test("empty project discussions do not download the conversation list", async ({
  account,
  client,
}) => {
  await storeTimeZone(account);
  const work = await project(account);
  const window = await client(account);
  const requests = requestsOf(window);
  await visit(window, undefined, "/tasks", { projectId: work.entityId });
  await expect(window.page.getByRole("heading", { name: work.name }).first()).toBeVisible();
  expect(await requests.take("before-discussions")).not.toContain(
    "GET /api/v1/messaging/conversations",
  );
  await selectProjectView(window.page, "Discussions");
  await expect(window.page.getByText("No discussions yet", { exact: true })).toBeVisible();
  expect(await requests.take("empty-project-discussions")).toEqual(["GET /api/v1/context/related"]);
});

test("tasks read each list once", async ({ account, client }) => {
  await storeTimeZone(account);
  const work = await project(account);
  const window = await client(account);
  const requests = requestsOf(window);

  await visit(window, undefined, "/tasks", { projectId: work.entityId });
  await expect(window.page.getByRole("heading", { name: work.name }).first()).toBeVisible();
  expect(await requests.take("tasks-cold-load")).toEqual(
    [
      ...shell,
      "GET /api/v1/labels",
      // Project field permissions load only for the archived notice or an opened editor.
      "GET /api/v1/objects/field-availability?objectKey=task&projectEntityId=:id",
      "GET /api/v1/record-sidebar",
      "GET /api/v1/tasks/project",
      "GET /api/v1/tasks/projects",
      "GET /api/v1/tasks/projects/:id/task-configuration",
      "GET /api/v1/tasks/projects?archived",
    ].sort(),
  );
  await selectProjectView(window.page, "Settings");
  const description = window.page.getByRole("textbox", { name: "Project description" });
  await expect(description).toBeVisible();
  await description.fill("Keep this project draft");
  expect(
    (await requests.take("tasks-first-settings")).filter(
      (path) => path === "GET /api/v1/objects/field-availability?objectKey=project",
    ),
  ).toHaveLength(1);
  await selectProjectView(window.page, "Tasks");
  await expect(description).toBeHidden();
  await selectProjectView(window.page, "Settings");
  await expect(description).toHaveValue("Keep this project draft");
});
