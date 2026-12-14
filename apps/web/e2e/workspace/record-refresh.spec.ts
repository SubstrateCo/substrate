import type { CrmExport } from "@substrate/contracts/crm/input";

import { result } from "../../../server/integration/test-support/api";
import { createCrm, readCrm, writeCrm } from "../../../server/integration/test-support/crm";
import type { Actor, Client } from "../test-support/fixtures";
import { test } from "../test-support/workspace-fixtures";
import { expect, type Page } from "@playwright/test";

type Kind = CrmExport["kind"];

const detailPaths = {
  contacts: "/api/v1/contacts/record",
  companies: "/api/v1/contacts/company",
  deals: "/api/v1/crm/deal",
} as const;
// The deal list and the pipeline board are separate reads.
const listPaths = {
  companies: ["/api/v1/contacts/companies"],
  deals: ["/api/v1/crm/deals", "/api/v1/crm/board"],
} as const;

async function record(actor: Actor, kind: Kind, view: "detail" | "collection") {
  const name = `Private ${kind} ${view} refresh`;
  const summary = `Private ${kind} ${view} context`;
  // Unchanged writes publish no realtime hint, so each refresh changes a field the checks ignore.
  let refreshes = 0;
  if (kind === "contacts") {
    const created = await createCrm(actor, {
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
          await writeCrm(actor, {
            action: "updateContact",
            entityId: created.entityId,
            displayName: name,
            givenName: `Refresh ${++refreshes}`,
            notes: summary,
          }),
        ),
    };
  }
  if (kind === "companies") {
    const created = await createCrm(actor, { action: "createCompany", name, summary });
    return {
      ...created,
      name,
      summary,
      refresh: async () =>
        result(
          await writeCrm(actor, {
            action: "updateCompany",
            entityId: created.entityId,
            name,
            summary,
            domain: `refresh-${++refreshes}.example.com`,
          }),
        ),
    };
  }
  const stages = await result<{ id: string }[]>(await readCrm(actor, "pipeline"));
  const customer = await createCrm(actor, {
    action: "createCompany",
    name: "Refresh deal customer",
  });
  const fields = {
    title: name,
    summary,
    stageId: stages[0]!.id,
    companyEntityId: customer.entityId,
  };
  const created = await createCrm(actor, { action: "createDeal", ...fields });
  let version = 1;
  return {
    ...created,
    name,
    summary,
    refresh: async () =>
      result(
        await writeCrm(actor, {
          action: "updateDeal",
          entityId: created.entityId,
          expectedVersion: version++,
          ...fields,
          expectedCloseDate: `2027-01-${10 + ++refreshes}`,
        }),
      ),
  };
}

async function failReads(page: Page, pathnames: string | readonly string[]) {
  let status = 500;
  await page.route(
    (url) => [pathnames].flat().includes(url.pathname),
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
  await user.page.goto(`${kind === "deals" ? "/crm" : "/contacts"}?${search}`);
  const detail = user.page.getByRole("dialog", {
    name: { contacts: "Contact", companies: "Company", deals: "Deal" }[kind],
    exact: true,
  });
  const failure = `Couldn’t load ${{ contacts: "contact", companies: "company", deals: "records" }[kind]}`;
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
    hasText: `Couldn’t refresh ${{ contacts: "contact", companies: "company", deals: "deal" }[kind]}`,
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

async function checkCollection(
  account: Actor,
  client: (actor: Actor) => Promise<Client>,
  kind: "companies" | "deals",
) {
  const saved = await record(account, kind, "collection");
  const user = await client(account);
  const { page } = user;
  const setStatus = await failReads(page, listPaths[kind]);
  const search = new URLSearchParams({
    workspaceId: account.organizationId,
    section: kind,
  });
  const since = user.events.length;
  await page.goto(`${kind === "deals" ? "/crm" : "/contacts"}?${search}`);
  await expect(page.getByText(`Couldn’t load ${kind}`, { exact: true })).toBeVisible();
  // The phone card list stays in the page beside the table, so count only what is shown.
  const name = page.getByText(saved.name, { exact: true }).filter({ visible: true });
  await expect(name).toHaveCount(0);
  setStatus(200);
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(name).toBeVisible();
  await user.waitForEvent(since, (event) => event.type === "ready", "Live updates are connected");
  if (kind === "deals") {
    await page.getByRole("radio", { name: "List", exact: true }).click();
    await expect(name).toBeVisible();
    await page.getByRole("radio", { name: "Pipeline", exact: true }).click();
    await expect(name).toBeVisible();
  }
  setStatus(500);
  await saved.refresh();
  const stale = page.locator("[data-sonner-toast]").filter({ hasText: `Couldn’t refresh ${kind}` });
  await expect(stale.first()).toBeVisible();
  await expect(name).toBeVisible();
  if (kind === "deals") {
    await page.getByRole("radio", { name: "List", exact: true }).click();
    await expect(name).toBeVisible();
  }
  setStatus(200);
  // The deal list and pipeline are separate reads, so each failed refresh has its own toast.
  await expect(async () => {
    const toast = stale.first();
    if (await toast.isVisible())
      await toast.getByRole("button", { name: "Retry", exact: true }).click({ timeout: 1000 });
    await expect(stale).toHaveCount(0, { timeout: 1000 });
  }).toPass();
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
}

// Each scenario has its own workspace, so only its own record's change hint can refresh it.
for (const kind of ["companies", "deals", "contacts"] as const) {
  test(`${kind} detail retries initial and cached failures, then clears data on access loss`, async ({
    account,
    client,
  }) => {
    await checkDetail(account, client, kind);
  });
}

for (const kind of ["companies", "deals"] as const) {
  test(`${kind} collection retries initial and cached failures, then clears rows on access loss`, async ({
    account,
    client,
  }) => {
    await checkCollection(account, client, kind);
  });
}
