import type { InterfacesWrite } from "@substrate/contracts/interfaces/definition";
import type { ServiceResult } from "@substrate/contracts/result";
import type { TablesWrite } from "@substrate/contracts/tables/input";

import { test, visit, type Actor } from "../test-support/fixtures";
import { captureScreenshot } from "../test-support/screenshots";
import { expect } from "@playwright/test";
import { randomUUID } from "node:crypto";

type Write<T> = T extends { organizationId: string } ? Omit<T, "organizationId"> : never;
type Request = Write<TablesWrite> | Write<InterfacesWrite> | { tableId: string };

async function send<T>(actor: Actor, path: string, data: Request): Promise<T> {
  const response = await actor.request.post(`/api/v1/${path}`, {
    data: { organizationId: actor.organizationId, ...data },
  });
  const result: ServiceResult<T> = await response.json();
  expect(result.success, JSON.stringify(result)).toBe(true);
  if (!result.success) throw new Error(result.error.message);
  return result.data;
}
const tables = <T>(actor: Actor, data: Write<TablesWrite>) =>
  send<T>(actor, "tables/mutations", data);
const interfaces = <T>(actor: Actor, data: Write<InterfacesWrite>) =>
  send<T>(actor, "interfaces/mutations", data);

test("daily bar inspection does not expose internal x/y labels to pointer or keyboard users", async ({
  account,
  client,
}) => {
  await enable(account);
  const created = await interfaces<{ entityId: string }>(account, {
    action: "createInterface",
    requestId: randomUUID(),
    name: "Daily token usage",
    definition: {
      spec: {
        root: "chart",
        state: { rows: [] },
        elements: {
          chart: {
            type: "Chart",
            props: {
              type: "bar",
              rows: { $state: "/rows" },
              x: "day",
              xLabel: "Date",
              series: [{ key: "total", label: "Token usage" }],
            },
          },
        },
      },
      scripts: { load: 'return { rows: [{ day: "2026-12-03", total: 574957192 }] }' },
    },
  });
  const user = await client(account);
  await visit(user, undefined, "/interfaces", { interfaceId: created.entityId });
  const chart = user.page.getByRole("img", { name: "bar chart of Token usage by day" });
  await expect(chart).toBeVisible();
  await chart.hover();
  const tooltip = user.page.locator(".ts-chart-tooltip");
  const checkTooltip = async () => {
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toContainText("Date");
    await expect(tooltip).toContainText("Dec 3, 2026");
    await expect(tooltip).toContainText("Token usage");
    await expect(tooltip).toContainText("574,957,192");
    await expect(tooltip.getByText("x", { exact: true })).toHaveCount(0);
    await expect(tooltip.getByText("y", { exact: true })).toHaveCount(0);
  };
  await checkTooltip();
  await user.page.mouse.move(0, 0);
  await expect(tooltip).not.toBeVisible();
  await chart.focus();
  await chart.press("Home");
  await checkTooltip();
});

async function enable(actor: Actor) {
  const response = await actor.request.patch("/api/v1/organizations/apps", {
    data: {
      organizationId: actor.organizationId,
      enabledApps: [
        "messages",
        "contacts",
        "interactions",
        "agents",
        "files",
        "tasks",
        "crm",
        "tables",
        "interfaces",
      ],
    },
  });
  expect(response.ok()).toBe(true);
}

/** A table, and an intake form over it: a text field, a submit action and a live count. */
async function intakeForm(actor: Actor) {
  await enable(actor);
  const request = randomUUID();
  const table = await tables<{ entityId: string }>(actor, {
    action: "createTable",
    requestId: randomUUID(),
    name: "Feature requests",
    columns: [{ id: request, name: "Request", type: "text", multiline: false }],
  });
  const count = `const page = await substrate.query_table_rows({ tableId: "${table.entityId}", limit: 100 })\nreturn { count: page.rows.length }`;
  await interfaces(actor, {
    action: "createInterface",
    requestId: randomUUID(),
    name: "Request intake",
    description: "Log a feature request and see the queue.",
    definition: {
      spec: {
        root: "page",
        state: { draft: "", count: 0 },
        elements: {
          page: { type: "Stack", props: { gap: "lg" }, children: ["stats", "form", "queue"] },
          stats: { type: "Grid", props: { columns: 2 }, children: ["total"] },
          total: { type: "Metric", props: { label: "Open requests", value: { $state: "/count" } } },
          form: { type: "Card", props: { title: "New request" }, children: ["field", "submit"] },
          field: {
            type: "TextInput",
            props: { label: "Request", value: { $bindState: "/draft" } },
            on: { submit: { action: "add", params: { text: { $state: "/draft" } } } },
          },
          submit: {
            type: "Button",
            props: { label: "Submit request" },
            on: { press: { action: "add", params: { text: { $state: "/draft" } } } },
          },
          queue: { type: "TableView", props: { tableId: table.entityId } },
        },
      },
      scripts: {
        load: count,
        actions: {
          add: `if (!params.text) return {}\nawait substrate.mutate_table_rows({ requestId: crypto.randomUUID(), tableId: "${table.entityId}", expectedSchemaVersion: 1, mutations: [{ action: "create", values: { "${request}": params.text } }] })\nconst page = await substrate.query_table_rows({ tableId: "${table.entityId}", limit: 100 })\nreturn { count: page.rows.length, draft: "" }`,
        },
      },
    },
  });
  return table;
}

test("the interface page keeps stale content but removes it after access is lost", async ({
  account,
  client,
}) => {
  await enable(account);
  const created = await interfaces<{ entityId: string }>(account, {
    action: "createInterface",
    requestId: randomUUID(),
    name: "Private dashboard",
    definition: {
      spec: {
        root: "page",
        elements: { page: { type: "Heading", props: { text: "Private results" } } },
      },
    },
  });
  const user = await client(account);
  await visit(user, undefined, "/interfaces", { interfaceId: created.entityId });
  const content = user.page.getByRole("heading", { name: "Private results", exact: true });
  await expect(content).toBeVisible();
  let status = 500;
  await user.page.route("**/api/v1/interfaces/interface?*", (route) =>
    route.fulfill({
      status,
      json: {
        success: false,
        error: { code: status === 500 ? "INTERNAL_ERROR" : "FORBIDDEN", message: "Unavailable" },
      },
    }),
  );
  await interfaces(account, {
    action: "updateInterface",
    interfaceId: created.entityId,
    requestId: randomUUID(),
    expectedVersion: 1,
    description: "Updated dashboard",
  });
  const stale = user.page
    .locator("[data-sonner-toast]")
    .filter({ hasText: "Couldn’t refresh interface" });
  await expect(stale).toBeVisible();
  await expect(content).toBeVisible();
  status = 403;
  await stale.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(user.page.getByText("Interface unavailable", { exact: true })).toBeVisible();
  await expect(content).toHaveCount(0);
  await expect(
    user.page.getByRole("heading", { name: "Private dashboard", exact: true }),
  ).toHaveCount(0);
  await expect(user.page.getByRole("button", { name: "Share", exact: true })).toHaveCount(0);
  await expect(user.page.getByRole("button", { name: "Try again", exact: true })).toHaveCount(0);
  await expect(user.page.getByRole("link", { name: "All interfaces", exact: true })).toBeVisible();
});

test("an owner deletes an interface, and it leaves the list", async ({ account, client }) => {
  await enable(account);
  const heading = (text: string) => ({
    spec: { root: "page", elements: { page: { type: "Heading", props: { text } } } },
  });
  await interfaces(account, {
    action: "createInterface",
    requestId: randomUUID(),
    name: "Kept dashboard",
    definition: heading("Kept results"),
  });
  const deleted = await interfaces<{ entityId: string }>(account, {
    action: "createInterface",
    requestId: randomUUID(),
    name: "Old dashboard",
    definition: heading("Old results"),
  });
  const user = await client(account);
  await visit(user, undefined, "/interfaces", { interfaceId: deleted.entityId });
  await expect(user.page.getByRole("heading", { name: "Old results", exact: true })).toBeVisible();
  await user.page.getByRole("button", { name: "More actions", exact: true }).click();
  await user.page.getByRole("menuitem", { name: "Delete interface", exact: true }).click();
  await user.page
    .getByRole("dialog", { name: 'Delete "Old dashboard"?' })
    .getByRole("button", { name: "Delete interface", exact: true })
    .click();
  await expect(user.page.getByRole("link", { name: /Kept dashboard/ })).toBeVisible();
  await expect(user.page.getByRole("link", { name: /Old dashboard/ })).toHaveCount(0);
  expect(new URL(user.page.url()).searchParams.has("interfaceId")).toBe(false);
  await user.page.reload();
  await expect(user.page.getByRole("link", { name: /Kept dashboard/ })).toBeVisible();
  await expect(user.page.getByRole("link", { name: /Old dashboard/ })).toHaveCount(0);
});

test("the entry page lists interfaces and opens only the chosen view, and an interface runs its scripts", async ({
  account,
  client,
}) => {
  const table = await intakeForm(account);
  await interfaces(account, {
    action: "createInterface",
    requestId: randomUUID(),
    name: "Sales overview",
    description: "Track pipeline health and revenue at a glance.",
    definition: {
      spec: {
        root: "page",
        elements: { page: { type: "Heading", props: { text: "Pipeline health" } } },
      },
    },
  });
  const user = await client(account);
  await user.page.addInitScript(() => localStorage.setItem("substrate-theme", "dark"));
  await visit(user, undefined, "/interfaces");
  const intake = user.page.getByRole("link", { name: /Request intake/ });
  const sales = user.page.getByRole("link", { name: /Sales overview/ });
  await expect(intake).toBeVisible();
  await expect(sales).toBeVisible();
  await expect(user.page.getByRole("button", { name: "Submit request" })).toHaveCount(0);
  await captureScreenshot(user.page, "interfaces-dark-entry");
  const search = user.page.getByRole("searchbox", { name: "Search interfaces" });
  await search.fill("revenue");
  await expect(sales).toBeVisible();
  await expect(intake).toHaveCount(0);
  await search.fill("missing");
  await expect(user.page.getByText("No matching interfaces", { exact: true })).toBeVisible();
  await search.fill("");
  await sales.click();
  await expect(
    user.page.getByRole("heading", { name: "Pipeline health", exact: true }),
  ).toBeVisible();
  await expect(user.page).toHaveURL(/interfaceId=/);
  await user.page.reload();
  await expect(
    user.page.getByRole("heading", { name: "Pipeline health", exact: true }),
  ).toBeVisible();
  await user.page.getByRole("link", { name: "All interfaces" }).click();
  await expect(intake).toBeVisible();
  await expect(sales).toBeVisible();

  await test.step("an interface runs its scripts on the device and writes through the viewer's access", async () => {
    await user.page.getByRole("link", { name: /Request intake/ }).click();
    await expect(
      user.page.getByRole("heading", { name: "Request intake", exact: true }),
    ).toBeVisible();
    const total = user.page.getByText("Open requests", { exact: true }).locator("..");
    await expect(total).toContainText("0");
    await expect(
      user.page.getByRole("region", { name: "Request intake" }).locator("[aria-busy]").first(),
    ).toHaveAttribute("aria-busy", "false");
    await user.page.getByLabel("Request", { exact: true }).fill("Dark mode for exports");
    await user.page.getByRole("button", { name: "Submit request", exact: true }).click();
    await expect(total).toContainText("1");
    await expect(user.page.getByLabel("Request", { exact: true })).toHaveValue("");
    await expect(user.page.getByText("Dark mode for exports", { exact: true })).toBeVisible();
    await captureScreenshot(user.page, "interfaces-dark-intake-form");
    await user.page.getByRole("link", { name: "All interfaces" }).click();
    await expect(user.page.getByRole("searchbox", { name: "Search interfaces" })).toBeVisible();
    const rows = await send<{ rows: { values: Record<string, string> }[] }>(
      account,
      "tables/query",
      { tableId: table.entityId },
    );
    expect(rows.rows.map((row) => Object.values(row.values))).toEqual([["Dark mode for exports"]]);
  });
});
