import { signIn } from "../test-support/auth";
import { conversation, conversationButton, test, visit } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("a delayed send response preserves a newer draft after leaving and returning", async ({
  actors,
  client,
}) => {
  const [pending, other] = await Promise.all([
    conversation(actors.sender),
    conversation(actors.sender),
  ]);
  const sender = await client(actors.sender);
  const { page } = sender;
  await visit(sender, pending.id);
  const editor = page.getByRole("textbox", { name: /^Message / });
  const held = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  await page.route("**/api/v1/messaging/messages", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const response = await route.fetch();
    started.resolve();
    await held.promise;
    await route.fulfill({ response });
  });
  const sent = `Pending message ${pending.id}`;
  try {
    await editor.fill(sent);
    await editor.press("Enter");
    await started.promise;
    await conversationButton(page, other.name).click();
    await expect(editor).toBeEmpty();
    await editor.fill("other destination");
    await conversationButton(page, pending.name).click();
    await expect(editor).toHaveText(sent);
    await editor.fill("newer draft");
    const completed = page.waitForResponse(
      (response) =>
        response.url().endsWith("/api/v1/messaging/messages") &&
        response.request().method() === "POST",
    );
    held.resolve();
    await completed;
    await expect(page.getByRole("article").filter({ hasText: sent })).toBeVisible();
    await expect(editor).toHaveText("newer draft");
    await conversationButton(page, other.name).click();
    await expect(editor).toHaveText("other destination");
  } finally {
    held.resolve();
  }
});

test("revoked conversation drafts do not return when access is granted again", async ({
  actors,
  client,
}) => {
  const channel = await conversation(actors.sender, [actors.member.email]);
  const member = await client(actors.member);
  const { page } = member;
  await visit(member, channel.id);
  const editor = page.getByRole("textbox", { name: /^Message / });
  await editor.fill("Private revoked draft");
  const response = await actors.sender.request.get("/api/v1/messaging/conversations/members", {
    params: { organizationId: actors.sender.organizationId, conversationId: channel.id },
  });
  expect(response.ok()).toBe(true);
  const { data } = await response.json();
  const actorId = data.find((item: { name: string }) => item.name === actors.member.name).actorId;
  const removed = await actors.sender.request.post("/api/v1/messaging/members/remove", {
    data: { organizationId: actors.sender.organizationId, conversationId: channel.id, actorId },
  });
  expect(removed.ok()).toBe(true);
  await expect(conversationButton(page, channel.name)).toHaveCount(0);
  await expect(editor).toHaveCount(0);
  await expect(page.getByText("Private revoked draft", { exact: true })).toHaveCount(0);
  const added = await actors.sender.request.post("/api/v1/messaging/members", {
    data: {
      organizationId: actors.sender.organizationId,
      conversationId: channel.id,
      emails: [actors.member.email],
    },
  });
  expect(added.ok()).toBe(true);
  await conversationButton(page, channel.name).click();
  await expect(editor).toBeEmpty();
});

test("sign-out clears drafts before another user opens the same conversation", async ({
  actors,
  client,
  freshSession,
}) => {
  test.setTimeout(30_000);
  const account = await freshSession(actors.sender);
  const channel = await conversation(account, [actors.member.email]);
  const sender = await client(account);
  const { page } = sender;
  await visit(sender, channel.id);
  const editor = page.getByRole("textbox", { name: /^Message / });
  await editor.fill("Owner-only unsent draft");
  await page.getByRole("button", { name: `Signed in as ${account.name}`, exact: true }).click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await page.getByRole("button", { name: "Discard drafts and continue", exact: true }).click();
  await expect(page).toHaveURL(/\/login/);
  await signIn(page, actors.member.email, actors.member.password);
  await expect(page).toHaveURL(/\/messages(?:\?|$)/);
  await conversationButton(page, channel.name).click();
  await expect(editor).toBeEmpty();
});
