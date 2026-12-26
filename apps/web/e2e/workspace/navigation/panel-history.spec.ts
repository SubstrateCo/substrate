import { result } from "../../../../server/integration/test-support/api";
import {
  createContactRecord,
  writeContactRecord,
} from "../../../../server/integration/test-support/contacts";
import { conversation, post, visit } from "../../test-support/fixtures";
import { project, selectProjectView } from "../../test-support/tasks";
import { test } from "../../test-support/workspace-fixtures";
import { parallelSteps } from "../viewports";
import { expect, type Page } from "@playwright/test";

async function mouseHistory(page: Page, button: "back" | "forward") {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: 400,
      y: 700,
      button: "none",
      buttons: 0,
    });
    await cdp.send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x: 400,
      y: 700,
      button,
      buttons: button === "back" ? 8 : 16,
      clickCount: 1,
    });
    await cdp.send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x: 400,
      y: 700,
      button,
      buttons: 0,
      clickCount: 1,
    });
  } finally {
    await cdp.detach();
  }
}

test("contact sheets dismiss back to their opener without closed-state entries", async ({
  account,
  client,
}) => {
  for (const displayName of ["Dismiss contact", "Double close"])
    await createContactRecord(account, { action: "createContact", displayName });
  // Each step has its own page, so the steps run side by side.
  await parallelSteps([
    [
      "two rapid Close events return once without skipping the originating list",
      async () => {
        const user = await client(account);
        const { page } = user;
        const sheet = page.getByRole("dialog", { name: "Contact", exact: true });
        await visit(user, undefined, "/messages");
        await visit(user, undefined, "/contacts");
        const base = page.url();
        await page.getByRole("link", { name: "Double close", exact: true }).click();
        await expect(sheet).toBeVisible();
        await expect(
          sheet.getByRole("heading", { name: "Double close", exact: true }),
        ).toBeVisible();
        await sheet
          .getByRole("button", { name: "Close contact", exact: true })
          .evaluate((button) => {
            button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
            button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
          });
        await expect(sheet).toHaveCount(0);
        await expect(page).toHaveURL(base);
        await page.goForward();
        await expect(sheet).toBeVisible();
      },
    ],

    ...(["close", "escape"] as const).map((dismiss): [string, () => Promise<void>] => [
      `${dismiss} returns through contact history without adding a closed-state entry`,
      async () => {
        const user = await client(account);
        const { page } = user;
        const sheet = page.getByRole("dialog", { name: "Contact", exact: true });

        await visit(user, undefined, "/messages");
        await visit(user, undefined, "/contacts");
        const base = page.url();
        await page.getByRole("link", { name: "Dismiss contact", exact: true }).click();
        await expect(sheet).toBeVisible();
        const length = await page.evaluate(() => history.length);
        if (dismiss === "close")
          await sheet.getByRole("button", { name: "Close contact", exact: true }).click();
        else await page.keyboard.press("Escape");
        await expect(sheet).toHaveCount(0);
        await expect(page).toHaveURL(base);
        expect(await page.evaluate(() => history.length)).toBe(length);
        await page.goForward();
        await expect(sheet).toBeVisible();
        await page.goBack();
        await expect(sheet).toHaveCount(0);
        await page.goBack();
        await expect(page).toHaveURL(/\/messages(?:\?|$)/);
      },
    ]),
  ]);
});

test("contact history survives unscoped URLs, mouse navigation, direct loads, and reloads", async ({
  account,
  client,
}) => {
  for (const displayName of [
    "History first",
    "History second",
    "Reloaded contact",
    "Scoped history",
  ])
    await createContactRecord(account, { action: "createContact", displayName });
  const direct = await createContactRecord(account, {
    action: "createContact",
    displayName: "Direct contact",
  });
  // Each step has its own page, so the steps run side by side.
  await parallelSteps([
    [
      "panel Back returns one record while Close returns to the list and Forward preserves both",
      async () => {
        const user = await client(account);
        const { page } = user;
        await visit(user, undefined, "/contacts");
        for (const name of ["History first", "History second"]) {
          await page.getByRole("link", { name, exact: true }).click();
          await expect(
            page.getByRole("dialog").getByRole("heading", { name, exact: true }),
          ).toBeVisible();
        }
        const sheet = page.getByRole("dialog", { name: "Contact", exact: true });
        const length = await page.evaluate(() => history.length);
        await sheet.getByRole("button", { name: "Back to previous panel", exact: true }).click();
        await expect(
          sheet.getByRole("heading", { name: "History first", exact: true }),
        ).toBeVisible();
        await page.goForward();
        await expect(
          sheet.getByRole("heading", { name: "History second", exact: true }),
        ).toBeVisible();
        await sheet.getByRole("button", { name: "Close contact", exact: true }).click();
        await expect(sheet).toHaveCount(0);
        expect(await page.evaluate(() => history.length)).toBe(length);
        await page.goForward();
        await expect(
          sheet.getByRole("heading", { name: "History first", exact: true }),
        ).toBeVisible();
      },
    ],
    [
      "an unscoped app URL resolves its workspace before opening record history",
      async () => {
        const user = await client(account);
        const { page } = user;
        await page.goto("/contacts");
        await expect(page).toHaveURL(new RegExp(`workspaceId=${account.organizationId}`));
        await page.getByRole("link", { name: "Scoped history", exact: true }).click();
        const sheet = page.getByRole("dialog", { name: "Contact", exact: true });
        await expect(sheet).toBeVisible();
        await sheet.getByRole("button", { name: "Close contact", exact: true }).click();
        await expect(sheet).toHaveCount(0);
        await page.goForward();
        await expect(
          sheet.getByRole("heading", { name: "Scoped history", exact: true }),
        ).toBeVisible();
      },
    ],
    [
      "mouse Back and Forward traverse contact history without dismissal or losing the forward branch",
      async () => {
        const user = await client(account);
        const { page } = user;
        const sheet = page.getByRole("dialog", { name: "Contact", exact: true });
        await visit(user, undefined, "/contacts");
        for (const name of ["History first", "History second"]) {
          await page.getByRole("link", { name, exact: true }).click();
          await expect(sheet.getByRole("heading", { name, exact: true })).toBeVisible();
        }
        const length = await page.evaluate(() => history.length);
        await mouseHistory(page, "back");
        await expect(
          sheet.getByRole("heading", { name: "History first", exact: true }),
        ).toBeVisible();
        expect(await page.evaluate(() => history.length)).toBe(length);
        await mouseHistory(page, "forward");
        await expect(
          sheet.getByRole("heading", { name: "History second", exact: true }),
        ).toBeVisible();
        expect(await page.evaluate(() => history.length)).toBe(length);
        await sheet.getByRole("button", { name: "Close contact", exact: true }).click();
        await expect(sheet).toHaveCount(0);
        await page.goForward();
        await expect(
          sheet.getByRole("heading", { name: "History first", exact: true }),
        ).toBeVisible();
        await page.goForward();
        await expect(
          sheet.getByRole("heading", { name: "History second", exact: true }),
        ).toBeVisible();
      },
    ],

    [
      "a directly loaded contact closes in place instead of returning to another app",
      async () => {
        const user = await client(account);
        const { page } = user;
        const sheet = page.getByRole("dialog", { name: "Contact", exact: true });
        await visit(user, undefined, "/messages");
        await visit(user, undefined, "/contacts", { recordId: direct.entityId });
        await expect(sheet).toBeVisible();
        const length = await page.evaluate(() => history.length);
        await sheet.getByRole("button", { name: "Close contact", exact: true }).click();
        await expect(sheet).toHaveCount(0);
        expect(new URL(page.url()).pathname).toBe("/contacts");
        expect(await page.evaluate(() => history.length)).toBe(length);
        await page.goBack();
        await expect(page).toHaveURL(/\/messages(?:\?|$)/);
      },
    ],

    [
      "reloading a record loses opener proof and dismissal replaces only the current entry",
      async () => {
        const user = await client(account);
        const { page } = user;
        const sheet = page.getByRole("dialog", { name: "Contact", exact: true });
        await visit(user, undefined, "/contacts", { search: "Reloaded" });
        await page.getByRole("link", { name: "Reloaded contact", exact: true }).click();
        await page.reload();
        await expect(sheet).toBeVisible();
        const length = await page.evaluate(() => history.length);
        await sheet.getByRole("button", { name: "Close contact", exact: true }).click();
        await expect(sheet).toHaveCount(0);
        expect(new URL(page.url()).searchParams.get("search")).toBe("Reloaded");
        await expect(page.getByRole("link", { name: "Direct contact", exact: true })).toHaveCount(
          0,
        );
        expect(await page.evaluate(() => history.length)).toBe(length);
        await page.goBack();
        await expect(sheet).toHaveCount(0);
        await expect(
          page.getByRole("link", { name: "Reloaded contact", exact: true }),
        ).toBeVisible();
      },
    ],
  ]);
});

test("nested records, tasks, and threads close without creating history entries", async ({
  account,
  client,
}) => {
  const contact = await createContactRecord(account, {
    action: "createContact",
    displayName: "Nested contact",
  });
  const company = await createContactRecord(account, {
    action: "createCompany",
    name: "Nested company",
  });
  await result(
    await writeContactRecord(account, {
      action: "setAffiliation",
      contactEntityId: contact.entityId,
      companyEntityId: company.entityId,
      isPrimary: true,
    }),
  );
  const created = await project(account);
  const task = await post<{ id: string }>(account, "tasks/mutations", {
    action: "createTask",
    organizationId: account.organizationId,
    projectEntityId: created.entityId,
    title: "History task",
  });
  const channel = await conversation(account);
  const root = await post<{ id: string }>(account, "messaging/messages", {
    conversationId: channel.id,
    body: "History root",
  });
  await post(account, "messaging/messages", {
    conversationId: channel.id,
    threadId: root.id,
    body: "History reply",
  });
  // Each step has its own page, so the steps run side by side.
  await parallelSteps([
    [
      "nested companies return to their contact and remain reachable with Forward",
      async () => {
        const user = await client(account);
        const { page } = user;
        await visit(user, undefined, "/contacts");
        await page.getByRole("link", { name: "Nested contact", exact: true }).click();
        const parent = page.url();
        await page
          .getByRole("dialog", { name: "Contact", exact: true })
          .getByRole("region", { name: "Companies", exact: true })
          .getByRole("link", { name: "Nested company", exact: true })
          .click();
        const companySheet = page.getByRole("dialog", { name: "Company", exact: true });
        await expect(companySheet).toBeVisible();
        await companySheet.getByRole("button", { name: "Close company", exact: true }).click();
        await expect(page).toHaveURL(parent);
        await expect(page.getByRole("dialog", { name: "Contact", exact: true })).toBeVisible();
        await page.goForward();
        await expect(companySheet).toBeVisible();
        await page.goBack();
        await page.goBack();
        await expect(page.getByRole("dialog")).toHaveCount(0);
      },
    ],

    [
      "task history restores its tab and a cancelled dismissal keeps the draft and forward history",
      async () => {
        const user = await client(account);
        const { page } = user;
        await visit(user, undefined, "/tasks");
        await expect(page).toHaveURL(new RegExp(`projectId=${created.entityId}`));
        await page
          .getByRole("link", { name: /^Not started: History task/ })
          .getByText("History task", { exact: true })
          .click();
        const sheet = page.getByRole("dialog", { name: "Task", exact: true });
        await expect(sheet).toBeVisible();
        await selectProjectView(page, "Settings");
        await expect(sheet).toHaveCount(0);
        await page.goBack();
        await expect(page).toHaveURL(new RegExp(`taskId=${task.id}`));
        await expect(page.getByRole("region", { name: "Project tasks" })).toBeVisible();
        await expect(sheet).toBeVisible();
        await sheet.getByRole("button", { name: "Edit task", exact: true }).click();
        await sheet.getByLabel("Task title", { exact: true }).fill("Unsaved history task");
        const selected = page.url();
        const length = await page.evaluate(() => history.length);
        await sheet.getByRole("button", { name: "Close task", exact: true }).click();
        await page.getByRole("button", { name: "Keep editing", exact: true }).click();
        await expect(page).toHaveURL(selected);
        await expect(sheet.getByLabel("Task title", { exact: true })).toHaveValue(
          "Unsaved history task",
        );
        await sheet.getByRole("button", { name: "Close task", exact: true }).click();
        await page.getByRole("button", { name: "Discard changes", exact: true }).click();
        await expect(sheet).toHaveCount(0);
        expect(await page.evaluate(() => history.length)).toBe(length);
        await page.goForward();
        await expect(
          sheet.getByRole("heading", { name: "History task", exact: true }),
        ).toBeVisible();
      },
    ],

    [
      "Escape dismisses shared links before its covered thread without adding history",
      async () => {
        const user = await client(account);
        const { page } = user;
        await visit(user);
        await page
          .getByRole("article")
          .filter({ has: page.getByText("History root", { exact: true }) })
          .getByRole("button", { name: /^1 reply/ })
          .click();
        const thread = page.getByRole("complementary", { name: "Thread", exact: true });
        await expect(thread).toBeVisible();
        const selected = page.url();
        const length = await page.evaluate(() => history.length);
        await page.getByRole("button", { name: "Conversation actions", exact: true }).click();
        await page.getByRole("menuitem", { name: "Shared links", exact: true }).click();
        const links = page.getByRole("dialog", { name: "Shared links", exact: true });
        await expect(links).toBeVisible();
        await expect(page.getByRole("menu")).toHaveCount(0);
        await expect(links).toBeFocused();
        await page.mouse.click(400, 700);
        await expect(links).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(links).toHaveCount(0);
        await expect(
          page.getByRole("button", { name: "Conversation actions", exact: true }),
        ).toBeFocused();
        await expect(page).toHaveURL(selected);
        await expect(thread.getByText("History reply", { exact: true })).toBeVisible();
        await thread.getByRole("textbox", { name: "Reply in thread", exact: true }).focus();
        await expect(page.getByRole("tooltip")).toHaveCount(0);
        await page.keyboard.press("Escape");
        await expect(thread).toHaveCount(0);
        expect(await page.evaluate(() => history.length)).toBe(length);
        await page.goForward();
        await expect(thread.getByText("History reply", { exact: true })).toBeVisible();
      },
    ],
    [
      "a utility cannot hide a newly opened record or return after that record closes",
      async () => {
        const user = await client(account);
        const { page } = user;
        await visit(user, undefined, "/messages", {
          conversationId: channel.id,
          sourceType: "contact",
          sourceId: contact.entityId,
        });
        await page.getByRole("button", { name: "Conversation actions", exact: true }).click();
        await page.getByRole("menuitem", { name: "Shared links", exact: true }).click();
        const links = page.getByRole("dialog", { name: "Shared links", exact: true });
        await expect(links).toBeVisible();
        await page.getByRole("link", { name: "Nested contact", exact: true }).click();
        const record = page.getByRole("dialog", { name: "Contact", exact: true });
        await expect(record).toBeVisible();
        await expect(links).toHaveCount(0);
        await record.getByRole("button", { name: "Close contact", exact: true }).click();
        await expect(page.getByRole("dialog")).toHaveCount(0);
        await page.goForward();
        await expect(record).toBeVisible();
        await expect(links).toHaveCount(0);
      },
    ],
    [
      "closing a thread returns to the conversation without creating a history entry",
      async () => {
        const user = await client(account);
        const { page } = user;
        await visit(user);
        await expect(page).toHaveURL(new RegExp(`conversationId=${channel.id}`));
        await page
          .getByRole("article")
          .filter({ has: page.getByText("History root", { exact: true }) })
          .getByRole("button", { name: /^1 reply/ })
          .click();
        const thread = page.getByRole("complementary", { name: "Thread", exact: true });
        await expect(thread).toBeVisible();
        const length = await page.evaluate(() => history.length);
        await thread.getByRole("button", { name: "Close thread", exact: true }).click();
        await expect(thread).toHaveCount(0);
        expect(await page.evaluate(() => history.length)).toBe(length);
        await page.goForward();
        await expect(thread.getByText("History reply", { exact: true })).toBeVisible();
      },
    ],
  ]);
});
