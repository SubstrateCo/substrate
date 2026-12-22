import type { ContactsExport } from "@substrate/contracts/contacts/records";

import { result } from "../../../server/integration/test-support/api";
import {
  createContactRecord,
  writeContactRecord,
} from "../../../server/integration/test-support/contacts";
import type { Actor, Client } from "../test-support/fixtures";
import { test } from "../test-support/workspace-fixtures";
import { expect, type Page } from "@playwright/test";

type Kind = ContactsExport["kind"];

const detailPaths = {
  contacts: "/api/v1/contacts/record",
  companies: "/api/v1/contacts/company",
} as const;

async function record(actor: Actor, kind: Kind, view: "detail" | "collection") {
  const name = `Private ${kind} ${view} refresh`;
  const summary = `Private ${kind} ${view} context`;
  // Unchanged writes publish no realtime hint, so each refresh changes a field the checks ignore.
  let refreshes = 0;
  if (kind === "contacts") {
    const created = await createContactRecord(actor, {
      action: "createContact",
      displayName: name,
      notes: summary,
    });
    return {
      ...created,
      name,
      summary,
      refresh: async () =>
        result(
          await writeContactRecord(actor, {
            action: "updateContact",
            entityId: created.entityId,
            displayName: name,
            givenName: `Refresh ${++refreshes}`,
            notes: summary,
          }),
        ),
    };
  }
  const created = await createContactRecord(actor, { action: "createCompany", name, summary });
  return {
    ...created,
    name,
    summary,
    refresh: async () =>
      result(
        await writeContactRecord(actor, {
          action: "updateCompany",
          entityId: created.entityId,
          name,
          summary,
          domain: `refresh-${++refreshes}.example.com`,
        }),
      ),
  };
}

async function failReads(page: Page, pathname: string) {
  let status = 500;
  await page.route(
    (url) => url.pathname === pathname,
    (route) =>
      status === 200
        ? route.continue()
        : route.fulfill({
            status,
            contentType: "application/json",
            body: JSON.stringify({
              success: false,
              error: {
                code: status === 403 ? "FORBIDDEN" : "INTERNAL_ERROR",
                message: "Unreviewed private server message",
              },
            }),
          }),
  );
  return (next: number) => {
    status = next;
  };
}

async function checkDetail(account: Actor, client: (actor: Actor) => Promise<Client>, kind: Kind) {
  const saved = await record(account, kind, "detail");
  const user = await client(account);
  const { page } = user;
  const setStatus = await failReads(user.page, detailPaths[kind]);
  const search = new URLSearchParams({
    workspaceId: account.organizationId,
    recordId: saved.entityId,
  });
  search.set("section", kind === "contacts" ? "people" : kind);
  const since = user.events.length;
  await user.page.goto(`/contacts?${search}`);
  const detail = user.page.getByRole("dialog", {
    name: { contacts: "Contact", companies: "Company" }[kind],
    exact: true,
  });
  const failure = `Couldn’t load ${{ contacts: "contact", companies: "company" }[kind]}`;
  await expect(detail.getByText(failure, { exact: true })).toBeVisible();
  await expect(detail.getByText(saved.name, { exact: true })).toHaveCount(0);
  setStatus(200);
  await detail.getByRole("button", { name: "Try again", exact: true }).click();
  const heading = detail.getByRole("heading", { name: saved.name, exact: true });
  await expect(heading).toBeVisible();
  await expect(detail.getByText(saved.summary, { exact: true })).toBeVisible();
  await user.waitForEvent(since, (event) => event.type === "ready", "Live updates are connected");
  setStatus(500);
  await saved.refresh();
  const stale = page.locator("[data-sonner-toast]").filter({
    hasText: `Couldn’t refresh ${{ contacts: "contact", companies: "company" }[kind]}`,
  });
  await expect(stale).toBeVisible();
  await expect(heading).toBeVisible();
  await expect(detail.getByText(saved.summary, { exact: true })).toBeVisible();
  await expect(detail.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await expect(detail.getByText(failure, { exact: true })).toHaveCount(0);
  await expect(page.getByText("Unreviewed private server message")).toHaveCount(0);
  setStatus(200);
  await stale.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(stale).toHaveCount(0);
  await expect(heading).toBeVisible();
  setStatus(403);
  await saved.refresh();
  await expect(detail.getByText("Record unavailable", { exact: true })).toBeVisible();
  await expect(heading).toHaveCount(0);
  await expect(detail.getByText(saved.summary, { exact: true })).toHaveCount(0);
  await expect(detail.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  await expect(detail.getByRole("button", { name: "Try again", exact: true })).toHaveCount(0);
}

test("companies collection retries initial and cached failures, then clears rows on access loss", async ({
  account,
  client,
}) => {
  const kind = "companies";
  const saved = await record(account, kind, "collection");
  const user = await client(account);
  const { page } = user;
  const setStatus = await failReads(page, "/api/v1/contacts/companies");
  const search = new URLSearchParams({
    workspaceId: account.organizationId,
    section: kind,
  });
  const since = user.events.length;
  await page.goto(`/contacts?${search}`);
  await expect(page.getByText(`Couldn’t load ${kind}`, { exact: true })).toBeVisible();
  // The phone card list stays in the page beside the table, so count only what is shown.
  const name = page.getByText(saved.name, { exact: true }).filter({ visible: true });
  await expect(name).toHaveCount(0);
  setStatus(200);
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(name).toBeVisible();
  await user.waitForEvent(since, (event) => event.type === "ready", "Live updates are connected");
  setStatus(500);
  await saved.refresh();
  const stale = page.locator("[data-sonner-toast]").filter({ hasText: `Couldn’t refresh ${kind}` });
  await expect(stale).toBeVisible();
  await expect(name).toBeVisible();
  setStatus(200);
  await stale.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(stale).toHaveCount(0);
  await expect(name).toBeVisible();
  setStatus(403);
  await saved.refresh();
  await expect(
    page.getByText(`${kind.charAt(0).toUpperCase()}${kind.slice(1)} unavailable`, {
      exact: true,
    }),
  ).toBeVisible();
  await expect(name).toHaveCount(0);
  await expect(page.getByText(/Page 1 ·/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Try again", exact: true })).toHaveCount(0);
});

// Each scenario has its own workspace, so only its own record's change hint can refresh it.
for (const kind of ["companies", "contacts"] as const) {
  test(`${kind} detail retries initial and cached failures, then clears data on access loss`, async ({
    account,
    client,
  }) => {
    await checkDetail(account, client, kind);
  });
}
