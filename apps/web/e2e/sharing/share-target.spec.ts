import { provisionVerifiedAccount } from "../../../server/integration/test-support/auth";
import { Mailpit } from "../../../server/integration/test-support/mailpit";
import { provisionWorkspaceSession } from "../../../server/integration/test-support/organizations";
import { signIn } from "../test-support/auth";
import { conversation, isolateContext, post } from "../test-support/fixtures";
import { protocolRequest } from "../test-support/protocol-request";
import { test } from "../test-support/workspace-fixtures";
import { expect, type Page } from "@playwright/test";
import { z } from "zod";

// OS registration is checked on real devices. These tests start at the worker's staged payload.
async function stageShare(page: Page, body: string, filename?: string) {
  isolateContext(page);
  // Private WebKit contexts drop Cache Storage when their last page leaves the
  // origin. Keep the staging page alive in place of the blocked service worker.
  const source =
    page.context().browser()?.browserType().name() === "webkit"
      ? await page.context().newPage()
      : page;
  await source.goto("/share");
  return source.evaluate(
    ({ text, filename }) =>
      navigator.locks.request("substrate-incoming-shares", async () => {
        const id = crypto.randomUUID();
        const cache = await caches.open("substrate-incoming-shares");
        if (filename) {
          const form = new FormData();
          form.append("files", new File(["Shared note"], filename, { type: "text/plain" }));
          await cache.put(`/__incoming_shares__/${id}/files`, new Response(form));
        }
        await cache.put(
          new URL(`/__incoming_shares__/${id}`, location.origin),
          Response.json({
            id,
            userId: null,
            body: text,
            fileCount: filename ? 1 : undefined,
            expiresAt: Date.now() + 3_600_000,
            submission: null,
            receipt: null,
          }),
        );
        return id;
      }),
    { text: body, filename },
  );
}

async function sharedMessages(page: Page, organizationId: string, conversationId: string) {
  const response = await protocolRequest(page.request).get(
    `${process.env.PLAYWRIGHT_API_URL}/api/v1/messaging/messages`,
    { params: { organizationId, conversationId } },
  );
  expect(response.ok()).toBe(true);
  return z
    .object({
      success: z.literal(true),
      data: z.array(z.object({ body: z.string() })),
    })
    .parse(await response.json()).data;
}

const submission = z.object({
  organizationId: z.string(),
  conversationId: z.string(),
  body: z.string(),
  requestId: z.uuid(),
});

test("a suggested recent channel never sends automatically and cannot override a chosen destination", async ({
  account,
  client,
}) => {
  const suggested = await conversation(account);
  const chosen = await conversation(account);
  await post(account, "messaging/messages", {
    conversationId: suggested.id,
    body: "Previous message",
  });
  const { page } = await client(account);
  const body = `Explicit destination ${crypto.randomUUID()}`;
  const draftId = await stageShare(page, body);
  const sends: z.infer<typeof submission>[] = [];
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      new URL(request.url()).pathname === "/api/v1/messaging/messages"
    )
      sends.push(submission.parse(request.postDataJSON()));
  });
  await page.goto(`/share/${draftId}`);
  await expect(page.getByLabel("Conversation", { exact: true })).toContainText(suggested.name);
  await expect(page.getByRole("button", { name: "Send message", exact: true })).toBeEnabled();
  expect(sends).toHaveLength(0);
  await page.getByLabel("Conversation", { exact: true }).click();
  await page.getByRole("option", { name: chosen.name, exact: true }).click();
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Message sent", exact: true })).toBeVisible();
  expect(sends).toEqual([
    {
      organizationId: account.organizationId,
      conversationId: chosen.id,
      body,
      requestId: draftId,
    },
  ]);
  expect(await sharedMessages(page, account.organizationId, chosen.id)).toContainEqual({ body });
  expect(await sharedMessages(page, account.organizationId, suggested.id)).not.toContainEqual({
    body,
  });
});

test("switching workspace preserves an incoming share but clears its old conversation", async ({
  account,
  client,
}) => {
  const firstId = account.organizationId;
  const firstChannel = await conversation(account);
  const secondName = `Share workspace ${crypto.randomUUID()}`;
  const second = await provisionWorkspaceSession(
    account.request,
    secondName,
    `share-${crypto.randomUUID()}`,
  );
  account.organizationId = second.id;
  const secondChannel = await conversation(account);
  const activated = await account.request.post("/api/auth/organization/set-active", {
    data: { organizationId: firstId },
  });
  expect(activated.ok()).toBe(true);
  account.organizationId = firstId;
  account.state = await account.request.storageState();

  const { page } = await client(account);
  const body = `Shared link ${crypto.randomUUID()}`;
  const draftId = await stageShare(page, body);
  const sends: z.infer<typeof submission>[] = [];
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      new URL(request.url()).pathname === "/api/v1/messaging/messages"
    )
      sends.push(submission.parse(request.postDataJSON()));
  });
  await page.goto(`/share/${draftId}`);
  await expect(page.getByLabel("Message", { exact: true })).toHaveValue(body);
  await page.getByLabel("Conversation", { exact: true }).click();
  await page.getByRole("option", { name: firstChannel.name, exact: true }).click();
  await page.getByLabel("Message", { exact: true }).fill(`${body}\nMy note`);
  await page.getByLabel("Workspace", { exact: true }).click();
  await page.getByRole("option", { name: secondName, exact: true }).click();
  await expect(page.getByLabel("Conversation", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Switch workspace to continue", exact: true }).click();
  await expect(page.getByLabel("Message", { exact: true })).toHaveValue(`${body}\nMy note`);
  await expect(page.getByLabel("Workspace", { exact: true })).toContainText(secondName);
  expect(sends).toHaveLength(0);
  await page.getByLabel("Conversation", { exact: true }).click();
  await expect(page.getByRole("option", { name: firstChannel.name, exact: true })).toHaveCount(0);
  await page.getByRole("option", { name: secondChannel.name, exact: true }).click();
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Message sent", exact: true })).toBeVisible();
  expect(sends).toEqual([
    {
      organizationId: second.id,
      conversationId: secondChannel.id,
      body: `${body}\nMy note`,
      requestId: draftId,
    },
  ]);
  expect(await sharedMessages(page, second.id, secondChannel.id)).toContainEqual({
    body: `${body}\nMy note`,
  });
});

test("reloading after a lost send response retries the original message without a duplicate", async ({
  account,
  client,
}) => {
  const channel = await conversation(account);
  const { page } = await client(account);
  const body = `Retry-safe share ${crypto.randomUUID()}`;
  const draftId = await stageShare(page, body, "note.txt");
  const attempts: string[][] = [];
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      new URL(request.url()).pathname === "/api/v1/messaging/messages"
    )
      attempts.push(
        z.object({ attachmentFileIds: z.array(z.uuid()) }).parse(request.postDataJSON())
          .attachmentFileIds,
      );
  });
  await page.goto(`/share/${draftId}`);
  await page.getByLabel("Conversation", { exact: true }).click();
  await page.getByRole("option", { name: channel.name, exact: true }).click();
  await page.route(
    "**/api/v1/messaging/messages",
    async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      const response = await route.fetch();
      expect(response.ok()).toBe(true);
      await route.abort("failed");
    },
    { times: 1 },
  );
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(page.getByRole("button", { name: "Retry send", exact: true })).toBeEnabled();
  await page.reload();
  await expect(page.getByLabel("Caption (optional)", { exact: true })).toHaveValue(body);
  await expect(page.getByLabel("Caption (optional)", { exact: true })).toBeDisabled();
  await expect(page.getByLabel("Workspace", { exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Retry send", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Message sent", exact: true })).toBeVisible();
  const messages = await sharedMessages(page, account.organizationId, channel.id);
  expect(messages.filter((message) => message.body === body)).toHaveLength(1);
  expect(attempts[0]).toHaveLength(1);
  expect(attempts).toEqual([attempts[0], attempts[0]]);
  expect(
    await page.evaluate(
      async (id) => !!(await caches.match(`/__incoming_shares__/${id}/files`)),
      draftId,
    ),
  ).toBe(false);
});

test("a recent channel in another workspace stays selected through switching and requires an explicit send", async ({
  account,
  client,
}) => {
  const firstId = account.organizationId;
  const secondName = `Recent workspace ${crypto.randomUUID()}`;
  const second = await provisionWorkspaceSession(
    account.request,
    secondName,
    `recent-${crypto.randomUUID()}`,
  );
  account.organizationId = second.id;
  const channel = await conversation(account);
  await post(account, "messaging/messages", {
    conversationId: channel.id,
    body: "Previous message",
  });
  const activated = await account.request.post("/api/auth/organization/set-active", {
    data: { organizationId: firstId },
  });
  expect(activated.ok()).toBe(true);
  account.organizationId = firstId;
  account.state = await account.request.storageState();
  const { page } = await client(account);
  const body = `Recent destination share ${crypto.randomUUID()}`;
  const draftId = await stageShare(page, body);
  const sends: z.infer<typeof submission>[] = [];
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      new URL(request.url()).pathname === "/api/v1/messaging/messages"
    )
      sends.push(submission.parse(request.postDataJSON()));
  });
  await page.goto(`/share/${draftId}`);
  await page
    .getByRole("button", { name: `Choose ${channel.name} in ${secondName}`, exact: true })
    .click();
  await expect(page.getByLabel("Workspace", { exact: true })).toContainText(secondName);
  await expect(page.getByLabel("Conversation", { exact: true })).toHaveCount(0);
  expect(sends).toHaveLength(0);
  await page.getByRole("button", { name: "Switch workspace to continue", exact: true }).click();
  await expect(page.getByLabel("Conversation", { exact: true })).toContainText(channel.name);
  await expect(page.getByLabel("Message", { exact: true })).toHaveValue(body);
  await page.reload();
  await expect(page.getByLabel("Conversation", { exact: true })).toContainText(channel.name);
  expect(sends).toHaveLength(0);
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Message sent", exact: true })).toBeVisible();
  expect(sends).toEqual([
    {
      organizationId: second.id,
      conversationId: channel.id,
      body,
      requestId: draftId,
    },
  ]);
  expect(await sharedMessages(page, second.id, channel.id)).toContainEqual({ body });
});

test("sign-in returns to the staged share without putting its content in the URL", async ({
  account,
  client,
}) => {
  const { page } = await client(account);
  const body = `Preserve through sign-in ${crypto.randomUUID()}`;
  const draftId = await stageShare(page, body);
  await page.context().clearCookies();
  await page.goto(`/share/${draftId}`);
  await expect(page).toHaveURL(/\/login/);
  await signIn(page, account.email, account.password);
  await expect(page).toHaveURL(new RegExp(`/share/${draftId}$`));
  await expect(page.getByLabel("Message", { exact: true })).toHaveValue(body);
  await page.reload();
  await expect(page.getByLabel("Message", { exact: true })).toHaveValue(body);
});

test("sign-out removes incoming share content before another account can open its URL", async ({
  account,
  request,
  client,
}) => {
  const { page } = await client(account);
  const other = {
    name: "Another share recipient",
    email: `share-${crypto.randomUUID()}@example.test`,
    password: `Share-${crypto.randomUUID()}!`,
  };
  await provisionVerifiedAccount({ request }, new Mailpit(request), other);
  const body = `Private incoming share ${crypto.randomUUID()}`;
  const draftId = await stageShare(page, body);
  await page.goto(`/share/${draftId}`);
  await expect(page.getByLabel("Message", { exact: true })).toHaveValue(body);
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page).toHaveURL(/\/login/);
  await signIn(page, other.email, other.password);
  await expect(page).toHaveURL(/\/organizations/);
  await page.goto(`/share/${draftId}`);
  await expect(
    page.getByRole("heading", { name: "This share is unavailable", exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      async () => (await (await caches.open("substrate-incoming-shares")).keys()).length,
    ),
  ).toBe(0);
});
