import type { TableColumn } from "@substrate/contracts/tables/input";

import { createCrm, writeCrm } from "../../../../server/integration/test-support/crm";
import { seedCalendar } from "../../test-support/calendar";
import {
  conversation,
  post,
  test,
  visit,
  type Actor,
  type Client,
} from "../../test-support/fixtures";
import { captureScreenshot } from "../../test-support/screenshots";
import { project } from "../../test-support/tasks";
import { parallelSteps } from "../viewports";
import { expect, type Page } from "@playwright/test";
import { z } from "zod";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

async function capture(page: Page, name: string) {
  await captureScreenshot(page, `mobile-audit-${name}`, { fullPage: false });
  expect
    .soft(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      `${name}: the page does not overflow horizontally`,
    )
    .toBe(true);
}

type Open = (actor: Actor) => Promise<Client>;

test("mobile audit: contacts collection, detail and method forms", async ({ account, client }) => {
  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/contacts");
  await expect(page.getByRole("heading", { name: "Contacts", exact: true })).toBeVisible();
  await capture(page, "contacts-empty");
  await page.getByRole("button", { name: "New contact", exact: true }).first().click();
  await expect(page.getByRole("dialog", { name: "New contact", exact: true })).toBeVisible();
  await capture(page, "contacts-create");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();

  const contact = await createCrm(account, {
    action: "createContact",
    displayName: "Jordan Customer Success Operations",
    notes: "Coordinate the release review and follow-up with the customer success team.",
  });
  const value = "jordan.customer.success.and.release.operations@customer-success.example.test";
  const saved = await writeCrm(account, {
    action: "addIdentifier",
    contactEntityId: contact.entityId,
    type: "email",
    value,
    label: "Work",
  });
  expect(saved.ok()).toBe(true);
  await visit(user, undefined, "/contacts");
  await expect(page.getByRole("link", { name: /Jordan Customer Success/ })).toBeVisible();
  await capture(page, "contacts-list");
  // The method forms and the phone layout use their own contacts and pages, so they run side by side.
  const phoneValue = "riley.customer.success.and.release.operations@customer-success.example.test";
  const phoneContact = await createCrm(account, {
    action: "createContact",
    displayName: "Riley Launch Operations",
  });
  for (const identifier of [
    { type: "email", value: phoneValue, label: "Work" },
    { type: "phone", value: "+14155550123", extension: "321", label: "Mobile" },
  ] as const) {
    const added = await writeCrm(account, {
      action: "addIdentifier",
      contactEntityId: phoneContact.entityId,
      ...identifier,
    });
    expect(added.ok()).toBe(true);
  }
  await parallelSteps([
    [
      "contact detail and method forms",
      async () => {
        await visit(user, undefined, "/contacts", { recordId: contact.entityId });
        const methods = page.getByRole("region", { name: "Contact methods", exact: true });
        await expect(methods.getByText(value, { exact: true })).toBeVisible();
        await expect(methods.getByRole("link", { name: value, exact: true })).toHaveAttribute(
          "href",
          `mailto:${value}`,
        );
        await capture(page, "contacts-detail");
        await methods.getByRole("button", { name: "Edit contact method", exact: true }).click();
        const editor = page.getByRole("dialog", { name: "Edit contact method", exact: true });
        await expect(editor.getByLabel("Email address", { exact: true })).toHaveValue(value);
        await capture(page, "contacts-method-edit");
        await page.setViewportSize({ width: 320, height: 480 });
        await editor.getByLabel("Label", { exact: true }).fill("Launch");
        await capture(page, "contacts-method-short");
        await editor.getByRole("button", { name: "Save", exact: true }).click();
        await expect(editor).toHaveCount(0);
        await expect(methods.getByText("Launch", { exact: true })).toBeVisible();
        await methods.getByRole("button", { name: "Remove contact method", exact: true }).click();
        await expect(
          page.getByRole("dialog", { name: "Remove contact method?", exact: true }),
        ).toBeVisible();
        await capture(page, "contacts-method-remove");
        await page.getByRole("button", { name: "Cancel", exact: true }).click();
      },
    ],
    [
      "phone method links and desktop contact methods",
      async () => {
        const user = await client(account);
        const { page } = user;
        await page.setViewportSize({ width: 320, height: 480 });
        await visit(user, undefined, "/contacts", { recordId: phoneContact.entityId });
        const methods = page.getByRole("region", { name: "Contact methods", exact: true });
        const value = phoneValue;
        await expect(
          methods.getByRole("link", { name: "+14155550123 ext. 321", exact: true }),
        ).toHaveAttribute("href", "tel:+14155550123;ext=321");
        await capture(page, "contacts-phone");
        for (const width of [767, 768, 1280]) {
          await page.setViewportSize({ width, height: 900 });
          if (width < 768) {
            await expect(methods.getByRole("link", { name: value, exact: true })).toBeVisible();
          } else {
            await expect(methods.getByRole("link")).toHaveCount(0);
            await expect(methods.locator("p").filter({ hasText: value })).toBeVisible();
            await expect(
              methods.locator("p").filter({ hasText: "+14155550123 ext. 321" }),
            ).toBeVisible();
          }
        }
        await capture(page, "desktop-regression-contact-methods");
      },
    ],
  ]);
});

async function calendarAudit(account: Actor, client: Open) {
  const apps = await account.request.patch("/api/v1/organizations/apps", {
    data: {
      organizationId: account.organizationId,
      enabledApps: [
        "messages",
        "contacts",
        "interactions",
        "agents",
        "files",
        "tasks",
        "crm",
        "calendar",
      ],
    },
  });
  expect(apps.ok()).toBe(true);
  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/calendar");
  await expect(
    page.getByRole("heading", { name: "No calendars connected", exact: true }),
  ).toBeVisible();
  await capture(page, "calendar-empty");
  const saved = await seedCalendar(account);
  // Each view has its own page, so the views run side by side.
  await parallelSteps([
    ...(
      [
        ["agenda", "Agenda"],
        ["week", "Week"],
        ["month", "Month"],
      ] as const
    ).map(([view, label]): [string, () => Promise<void>] => [
      `calendar ${view}`,
      async () => {
        const user = await client(account);
        const { page } = user;
        await visit(user, undefined, "/calendar", { date: "2020-01-15", view });
        await expect(page.getByRole("combobox", { name: "Calendar view", exact: true })).toHaveText(
          label,
        );
        await expect(page.getByRole("link", { name: /Pricing review/ }).first()).toBeVisible();
        await capture(page, `calendar-${view}`);
        await page.setViewportSize({ width: 320, height: 568 });
        await capture(page, `calendar-${view}-320`);
      },
    ]),
    [
      "calendar event and filter",
      async () => {
        await visit(user, undefined, "/calendar", {
          date: "2020-01-15",
          view: "agenda",
          eventId: saved.eventId,
        });
        const event = page.getByRole("dialog", { name: "Event", exact: true });
        await expect(
          event.getByRole("heading", { name: "Pricing review", exact: true }),
        ).toBeVisible();
        await capture(page, "calendar-event");
        await event.getByRole("button", { name: "Close event", exact: true }).click();
        await page.getByRole("button", { name: "Calendars", exact: true }).click();
        await expect(
          page.getByRole("checkbox", { name: "Customer meetings", exact: true }),
        ).toBeVisible();
        await capture(page, "calendar-filter");
      },
    ],
  ]);
}

async function taskAudit(account: Actor, client: Open) {
  const created = await project(account);
  const task = await post<{ id: string }>(account, "tasks/mutations", {
    action: "createTask",
    organizationId: account.organizationId,
    projectEntityId: created.entityId,
    title: "Review the mobile release checklist with customer operations",
    description:
      "Check all release requirements.\n\nKeep the task title and description readable on a phone.",
  });
  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/tasks", { projectId: created.entityId, taskId: task.id });
  const detail = page.getByRole("region", { name: "Task details", exact: true });
  await expect(detail.getByRole("heading", { name: /Review the mobile/ })).toBeVisible();
  await capture(page, "task-detail");
  await detail.getByRole("button", { name: "Edit task", exact: true }).click();
  await expect(page.getByLabel("Task description", { exact: true })).toBeVisible();
  await capture(page, "task-editor");
  await page.setViewportSize({ width: 320, height: 480 });
  await page.getByLabel("Task description", { exact: true }).focus();
  await capture(page, "task-editor-short");
}

async function searchAudit(account: Actor, client: Open) {
  const name = "Mobile search customer";
  await createCrm(account, { action: "createContact", displayName: name });
  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/contacts");
  const input = page.getByRole("combobox", { name: "Search workspace", exact: true });
  const navigation = page.getByRole("navigation", { name: "Apps", exact: true });
  const openSearch = navigation.getByRole("button", { name: "Search", exact: true });
  await expect(page.getByRole("heading", { name: "Contacts", exact: true })).toBeVisible();
  await expect(input, "the search bar takes no room until search opens").toBeHidden();
  await openSearch.tap();
  await expect(input).toBeFocused();
  await input.fill(name);
  const panel = page.getByRole("region", { name: "Workspace search", exact: true });
  await expect(panel.getByRole("link", { name: `Contact: ${name}`, exact: true })).toBeVisible();
  await capture(page, "search-results");
  for (const tab of await panel.getByRole("tab").all()) {
    const box = await tab.boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);
    expect(box!.width).toBeGreaterThanOrEqual(44);
  }
  await panel.getByRole("link", { name: `Contact: ${name}`, exact: true }).click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  await expect(panel).toBeHidden();
  await expect(input).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { name, exact: true })).toBeHidden();
  await openSearch.tap();
  await expect(panel).toBeVisible();
  await input.fill(name);
  await panel.getByRole("tab", { name: "Channels", exact: true }).click();
  await expect(panel.getByText(`No results for “${name}”`, { exact: true })).toBeVisible();
  await capture(page, "search-channels-empty");
  await page.setViewportSize({ width: 320, height: 480 });
  await expect
    .poll(async () => {
      const selected = (await panel
        .getByRole("tab", { name: "Channels", exact: true })
        .boundingBox())!;
      const viewport = (await panel.boundingBox())!;
      return selected.x >= viewport.x && selected.x + selected.width <= viewport.x + viewport.width;
    })
    .toBe(true);
  await capture(page, "search-short");
  await panel.getByRole("button", { name: "Close", exact: true }).click();
  await expect(panel).toBeHidden();
  await expect(input).toBeHidden();
  await expect(openSearch).toBeFocused();
}

async function notificationsAudit(account: Actor, actors: { sender: Actor }, client: Open) {
  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/notifications");
  await expect(page.getByRole("region", { name: "Inbox", exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Updates", exact: true }).click();
  await capture(page, "notifications-empty");
  const channel = await conversation(actors.sender, [account.email], [account]);
  const root = await post<{ id: string }>(account, "messaging/messages", {
    conversationId: channel.id,
    body: "Mobile launch review",
  });
  for (const body of [
    "Review the mobile release plan.",
    "The launch review is ready for your approval.",
  ]) {
    await post(actors.sender, "messaging/messages", {
      conversationId: channel.id,
      threadId: root.id,
      body,
    });
  }
  await page.reload();
  await page.getByRole("tab", { name: "Updates", exact: true }).click();
  const list = page.getByRole("region", { name: "Notification activity", exact: true });
  const expand = list.getByRole("button", { name: "Show all 2 updates", exact: true });
  await expect(list.getByLabel("2 new updates", { exact: true })).toBeVisible();
  await capture(page, "notifications-grouped");
  await expand.click();
  await expect(
    page.getByRole("list", { name: "Group events", exact: true }).getByRole("link"),
  ).toHaveCount(2);
  await capture(page, "notifications-expanded");
  await page.setViewportSize({ width: 320, height: 568 });
  await capture(page, "notifications-expanded-320");
  await list.getByRole("button", { name: "Hide updates", exact: true }).click();
  await expect(page.getByRole("radio", { name: "Unread", exact: true })).toBeChecked();
  await expect(list.getByLabel("2 new updates", { exact: true })).toBeVisible();
  await expand.tap();
  await expect(
    page.getByRole("list", { name: "Group events", exact: true }).getByRole("link"),
  ).toHaveCount(2);
  await capture(page, "notifications-filtered");
  await list.getByRole("button", { name: "Mark as read", exact: true }).tap();
  await expect(
    page.getByRole("heading", { name: "You’re all caught up", exact: true }),
  ).toBeVisible();
  await expect(list).toHaveCount(0);
  await capture(page, "notifications-unread-empty");
}

test("mobile audit: tables empty, create, grid, column, cell, row, view and share", async ({
  account,
  client,
}) => {
  const apps = await account.request.patch("/api/v1/organizations/apps", {
    data: {
      organizationId: account.organizationId,
      enabledApps: [
        "messages",
        "contacts",
        "interactions",
        "agents",
        "files",
        "tasks",
        "crm",
        "tables",
      ],
    },
  });
  expect(apps.ok()).toBe(true);
  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/tables");
  await expect(page.getByRole("heading", { name: "No tables yet", exact: true })).toBeVisible();
  await capture(page, "tables-empty");
  await page.getByRole("button", { name: "New table", exact: true }).click();
  await page.getByLabel("Table name", { exact: true }).fill("Mobile customer launch tracker");
  await capture(page, "tables-create");
  await page.getByRole("button", { name: "Create table", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Mobile customer launch tracker", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "New row", exact: true }).click();
  await expect(page.getByRole("button", { name: "Open row", exact: true })).toHaveCount(1);
  await page.getByRole("button", { name: "Add column", exact: true }).click();
  await page.getByLabel("Column name", { exact: true }).fill("Release notes");
  await capture(page, "tables-column");
  await page.getByRole("button", { name: "Save column", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Edit Release notes: Not set", exact: true }),
  ).toBeVisible();
  await capture(page, "tables-grid");
  await page.getByRole("button", { name: "Edit Release notes: Not set", exact: true }).click();
  await page.getByLabel("Release notes", { exact: true }).fill("Customer launch review is ready.");
  await capture(page, "tables-cell");
  await page.getByRole("button", { name: "Save value", exact: true }).click();
  await page.getByRole("button", { name: "Open row", exact: true }).click();
  const row = page.getByRole("dialog", { name: "Table row", exact: true });
  await expect(row.getByText("Customer launch review is ready.", { exact: true })).toBeVisible();
  await capture(page, "tables-row");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /^Save view(?: changes)?$/ }).click();
  await expect(page.getByLabel("View name", { exact: true })).toBeVisible();
  await capture(page, "tables-save-view");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByRole("button", { name: "Share", exact: true }).click();
  await expect(
    page.getByRole("dialog", { name: "Share Mobile customer launch tracker", exact: true }),
  ).toBeVisible();
  await capture(page, "tables-share");
  await expect(page.getByRole("button", { name: "Review access", exact: true })).toBeDisabled();
  await expect(page.getByRole("list", { name: "People with access", exact: true })).toContainText(
    account.name,
  );
});

test("mobile audit: every table cell editor and column configuration", async ({
  account,
  client,
}) => {
  test.setTimeout(90_000);
  const apps = await account.request.patch("/api/v1/organizations/apps", {
    data: {
      organizationId: account.organizationId,
      enabledApps: [
        "messages",
        "contacts",
        "interactions",
        "agents",
        "files",
        "tasks",
        "crm",
        "tables",
      ],
    },
  });
  expect(apps.ok()).toBe(true);
  const columns: TableColumn[] = [
    { id: crypto.randomUUID(), name: "Text", type: "text", multiline: false },
    { id: crypto.randomUUID(), name: "Notes", type: "text", multiline: true },
    {
      id: crypto.randomUUID(),
      name: "Budget",
      type: "number",
      format: "currency",
      currency: "USD",
      decimals: 2,
    },
    { id: crypto.randomUUID(), name: "Owner", type: "actor", multiple: true },
    { id: crypto.randomUUID(), name: "Approved", type: "checkbox" },
    { id: crypto.randomUUID(), name: "Due", type: "date" },
    { id: crypto.randomUUID(), name: "Scheduled", type: "datetime" },
    { id: crypto.randomUUID(), name: "Website", type: "url" },
    {
      id: crypto.randomUUID(),
      name: "Stage",
      type: "select",
      options: [{ id: crypto.randomUUID(), name: "Ready" }],
    },
    {
      id: crypto.randomUUID(),
      name: "Tags",
      type: "multi_select",
      options: [{ id: crypto.randomUUID(), name: "Launch" }],
    },
  ];
  const created = await account.request.post("/api/v1/tables/mutations", {
    data: {
      action: "createTable",
      organizationId: account.organizationId,
      requestId: crypto.randomUUID(),
      name: "All mobile cell editors",
      columns,
    },
  });
  expect(created.ok()).toBe(true);
  const { data: table } = z
    .object({ data: z.object({ entityId: z.string() }) })
    .parse(await created.json());
  const row = await account.request.post("/api/v1/tables/mutations", {
    data: {
      action: "mutateRows",
      organizationId: account.organizationId,
      tableId: table.entityId,
      requestId: crypto.randomUUID(),
      expectedSchemaVersion: 1,
      mutations: [{ action: "create", values: {} }],
    },
  });
  expect(row.ok()).toBe(true);
  // The cell editors and the table navigation have their own pages, so they run side by side.
  await parallelSteps([
    [
      "every table cell editor",
      async () => {
        const user = await client(account);
        const { page } = user;
        await visit(user, undefined, "/tables", { tableId: table.entityId });
        for (const column of columns) {
          if (column.type === "checkbox") {
            // Boolean cells are direct checkboxes with no editor dialog (8dc9a3fb).
            await expect(
              page.getByRole("checkbox", { name: column.name, exact: true }),
            ).toBeVisible();
            continue;
          }
          await page.getByRole("button", { name: new RegExp(`^Edit ${column.name}:`) }).click();
          const dialog = page.getByRole("dialog", { name: `Edit ${column.name}`, exact: true });
          await expect(dialog).toBeVisible();
          if (column.type === "datetime") {
            const scheduled = dialog.getByLabel(column.name, { exact: true });
            await expect(scheduled).toHaveAttribute("type", "datetime-local");
            await scheduled.fill("2027-02-10T09:30");
            // Reload only after the save reaches the server.
            const saved = page.waitForResponse(
              (response) =>
                new URL(response.url()).pathname === "/api/v1/tables/mutations" &&
                response.request().method() === "POST",
            );
            await dialog.getByRole("button", { name: "Save value", exact: true }).click();
            expect((await saved).ok(), "The datetime value is saved").toBe(true);
            await page.reload();
            await page.getByRole("button", { name: /^Edit Scheduled:/ }).click();
            await expect(scheduled).toHaveValue("2027-02-10T09:30");
            const instant = await page.evaluate(() => new Date("2027-02-10T09:30").toISOString());
            for (const width of [767, 768, 1280]) {
              await page.setViewportSize({ width, height: 900 });
              if (width < 768) {
                await expect(scheduled).toHaveAttribute("type", "datetime-local");
                await expect(scheduled).toHaveValue("2027-02-10T09:30");
              } else {
                await expect(scheduled).toHaveAttribute("type", "text");
                await expect(scheduled).toHaveAttribute("placeholder", "2026-12-02T09:00:00+02:00");
                await expect(scheduled).toHaveValue(instant);
                await expect(
                  dialog.getByText("Use an ISO date and time with a time-zone offset.", {
                    exact: true,
                  }),
                ).toBeVisible();
              }
            }
            await capture(page, "desktop-regression-table-datetime");
            await page.setViewportSize({ width: 390, height: 844 });
            await expect(scheduled).toHaveAttribute("type", "datetime-local");
          }
          await capture(page, `tables-cell-${column.name.toLowerCase()}`);
          await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
        }
      },
    ],
    [
      "table navigation, columns, column types, and number filter",
      async () => {
        const user = await client(account);
        const { page } = user;
        await visit(user, undefined, "/tables", { tableId: table.entityId });
        await page.getByRole("link", { name: "All tables", exact: true }).click();
        await page.getByRole("button", { name: "New table", exact: true }).click();
        const newTable = page.getByRole("dialog", { name: "New table", exact: true });
        await newTable.getByLabel("Table name", { exact: true }).fill("Second mobile table");
        await newTable.getByRole("button", { name: "Create table", exact: true }).click();
        await expect(
          page.getByRole("heading", { name: "Second mobile table", exact: true }),
        ).toBeVisible();
        await page.getByRole("link", { name: "All tables", exact: true }).click();
        const firstTable = page.getByRole("link", { name: "All mobile cell editors", exact: true });
        await expect(firstTable).toBeInViewport();
        await expect(
          page.getByRole("link", { name: "Second mobile table", exact: true }),
        ).toBeInViewport();
        await capture(page, "tables-navigation");
        await firstTable.click();
        await expect(
          page.getByRole("heading", { name: "All mobile cell editors", exact: true }),
        ).toBeVisible();
        await page.getByRole("button", { name: "Columns", exact: true }).click();
        await expect(page.getByText("Website", { exact: true }).last()).toBeVisible();
        await capture(page, "tables-columns");
        await page.keyboard.press("Escape");
        await page.getByRole("button", { name: "Add column", exact: true }).click();
        for (const type of [
          "text",
          "number",
          "actor",
          "checkbox",
          "date",
          "datetime",
          "select",
          "multi_select",
          "url",
        ]) {
          await page.getByLabel("Type", { exact: true }).selectOption(type);
          await capture(page, `tables-column-${type}`);
        }
        await page.getByRole("button", { name: "Cancel", exact: true }).click();
        await page.getByRole("button", { name: "Filter", exact: true }).click();
        await page.getByRole("option", { name: "Budget", exact: true }).click();
        await expect(page.getByLabel("Value", { exact: true })).toBeVisible();
        await capture(page, "tables-number-filter");
      },
    ],
  ]);
});

// Each flow has its own workspace, as each started from an empty workspace of its own.
test("mobile audit: calendar empty, agenda, week, month and event", async ({ account, client }) => {
  await calendarAudit(account, client);
});

test("mobile audit: task detail and editor", async ({ account, client }) => {
  await taskAudit(account, client);
});

test("mobile audit: workspace search results, tabs, empty results and close", async ({
  account,
  client,
}) => {
  await searchAudit(account, client);
});

test("mobile audit: notifications empty, grouped, expanded and unread filter", async ({
  account,
  actors,
  client,
}) => {
  await notificationsAudit(account, actors, client);
});
