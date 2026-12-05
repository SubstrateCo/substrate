import { createCrm } from "../../../../server/integration/test-support/crm";
import { inviteMember } from "../../test-support/fixtures";
import { test } from "../../test-support/workspace-fixtures";
import { expect, type Locator, type Page, type TestInfo } from "@playwright/test";

async function expectSkeletonCells(table: Locator) {
  const headers = table.locator("thead th");
  const rows = table.locator('tbody tr[aria-hidden="true"]');
  await expect(rows).toHaveCount(3);
  const headerCount = await headers.count();
  expect(headerCount).toBeGreaterThan(0);
  for (const row of await rows.all()) {
    const cells = row.locator("td");
    await expect(cells).toHaveCount(headerCount);
    for (let index = 0; index < headerCount; index++) {
      const header = await headers.nth(index).boundingBox();
      const cell = await cells.nth(index).boundingBox();
      expect(header).not.toBeNull();
      expect(cell).not.toBeNull();
      expect(Math.abs(header!.x - cell!.x)).toBeLessThan(1);
      expect(Math.abs(header!.width - cell!.width)).toBeLessThan(1);
    }
  }
}
import { randomUUID } from "node:crypto";

const baseline = process.env.LAYOUT_SHIFT_AUDIT_PHASE === "before";

async function holdResponse(page: Page, pattern: string) {
  const ready = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  await page.route(pattern, async (route) => {
    const response = await route.fetch();
    expect(response.ok(), "The held response comes from the real backend").toBe(true);
    ready.resolve();
    await release.promise;
    await route.fulfill({ response });
  });
  return {
    ready: ready.promise,
    async close() {
      release.resolve();
      await page.unrouteAll({ behavior: "wait" });
    },
  };
}

async function geometry(results: Locator) {
  return results.evaluate((root) => {
    const origin = root.getBoundingClientRect();
    const visible = (element: Element) =>
      element.getBoundingClientRect().height > 0 &&
      getComputedStyle(element).visibility === "visible";
    const box = (element: Element) => {
      const rect = element.getBoundingClientRect();
      return {
        x: rect.x - origin.x,
        y: rect.y - origin.y,
        width: rect.width,
        height: rect.height,
      };
    };
    const table = [...root.querySelectorAll("table")].find(visible);
    const list = [...root.querySelectorAll("ul")].find(visible);
    let rows: Element[] = [];
    let presentation = "none";
    if (list) {
      rows = [...list.children].filter(visible);
      presentation = "cards";
    } else if (table) {
      rows = [...table.querySelectorAll("tbody tr")].filter(visible);
      presentation = "table";
    }
    return {
      presentation,
      width: origin.width,
      scrollWidth: root.scrollWidth,
      rows: rows.map(box),
      headers: table
        ? table
            .querySelectorAll("th")
            .values()
            .filter(visible)
            .map((header) => ({
              label: header.textContent.trim(),
              ...box(header),
              button: header.querySelector("button") ? box(header.querySelector("button")!) : null,
              disabled: header.querySelector("button")?.disabled ?? null,
            }))
            .toArray()
        : [],
    };
  });
}

type Geometry = Awaited<ReturnType<typeof geometry>>;

async function report(
  testInfo: TestInfo,
  loading: Geometry,
  loaded: Geometry,
  checks: { name: string; passed: boolean }[],
) {
  await testInfo.attach("table-layout-geometry", {
    body: JSON.stringify(
      { phase: baseline ? "before" : "after", loading, loaded, checks },
      null,
      2,
    ),
    contentType: "application/json",
  });
  if (!baseline) {
    for (const check of checks) expect.soft(check.passed, check.name).toBe(true);
  }
}

function close(a: number, b: number) {
  return Math.abs(a - b) <= 1;
}

function stableHeaders(loading: Geometry, loaded: Geometry) {
  return (
    loading.headers.length === loaded.headers.length &&
    loading.headers.every((header, index) => {
      const next = loaded.headers[index]!;
      return (
        header.label === next.label &&
        close(header.x, next.x) &&
        close(header.width, next.width) &&
        close(header.height, next.height) &&
        (next.button
          ? !!header.button &&
            close(header.button.x, next.button.x) &&
            close(header.button.width, next.button.width) &&
            close(header.button.height, next.button.height) &&
            header.disabled === true &&
            next.disabled === false
          : header.button === null)
      );
    })
  );
}

async function painted(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
  });
}

const screens = [
  { name: "desktop", viewport: { width: 1440, height: 900 } },
  { name: "mobile", viewport: { width: 390, height: 844 } },
] as const;

for (const kind of ["contacts", "companies"] as const) {
  test(`${kind} preserve initial loading geometry`, async ({ account, client }, testInfo) => {
    const names = Array.from({ length: 3 }, (_, index) => `Layout ${kind} ${index + 1}`);
    for (const name of names) {
      await createCrm(
        account,
        kind === "companies"
          ? { action: "createCompany", name }
          : { action: "createContact", displayName: name },
      );
    }
    // Each screen has its own page, so the screens run side by side.
    const results = await Promise.allSettled(
      screens.map((screen) =>
        test.step(`${screen.name} › ${kind} preserve initial loading geometry`, async () => {
          const user = await client(account);
          await user.page.setViewportSize(screen.viewport);
          const pattern =
            kind === "companies" ? "**/api/v1/contacts/companies?**" : "**/api/v1/contacts?**";
          const held = await holdResponse(user.page, pattern);
          let loading: Geometry;
          const results = user.page.locator('[data-slot="table-results"]');
          try {
            await user.page.goto(
              `/contacts?workspaceId=${account.organizationId}&section=${kind === "companies" ? "companies" : "people"}`,
            );
            await held.ready;
            await expect(
              results.locator('[data-slot="skeleton"]').filter({ visible: true }).first(),
            ).toBeVisible();
            if (screen.name === "desktop" && kind === "companies") {
              // The desktop table keeps its columns while the initial list loads.
              const table = user.page.getByRole("table", { name: "companies" });
              await expect(table).toBeVisible();
              await expectSkeletonCells(table);
              await expect(table.getByRole("columnheader").getByRole("button")).toHaveCount(0);
            }
            // Measure the held frame 700 ms into the held request.
            await user.page.waitForTimeout(700);
            await painted(user.page);
            loading = await geometry(results);
          } finally {
            await held.close();
          }
          for (const name of names) {
            await expect(
              user.page.getByRole("link", { name, exact: true }).filter({ visible: true }),
            ).toBeVisible();
          }
          await expect(results.locator('[data-slot="skeleton"]')).toHaveCount(0);
          await painted(user.page);
          const loaded = await geometry(results);
          await report(testInfo, loading, loaded, [
            {
              name: `${screen.name}: Loading uses the same responsive presentation as the loaded results`,
              passed: loading.presentation === loaded.presentation,
            },
            {
              name: `${screen.name}: The viewport chooses cards on mobile and a table on desktop`,
              passed: loaded.presentation === (screen.name === "mobile" ? "cards" : "table"),
            },
            {
              name: `${screen.name}: Loading does not introduce horizontal overflow`,
              passed: loading.scrollWidth <= loading.width + 1,
            },
            {
              name: `${screen.name}: The first skeleton row matches the loaded row height and top`,
              passed:
                !!loading.rows[0] &&
                !!loaded.rows[0] &&
                close(loading.rows[0].height, loaded.rows[0].height) &&
                close(loading.rows[0].y, loaded.rows[0].y),
            },
            ...(screen.name === "desktop"
              ? [
                  {
                    name: "desktop: Sortable headers keep their geometry and are disabled only during loading",
                    passed: stableHeaders(loading, loaded),
                  },
                ]
              : []),
          ]);
        }),
      ),
    );
    for (const result of results) if (result.status === "rejected") throw result.reason;
  });
}

test("desktop invitation rows keep their loading height and restore sorting after loading", async ({
  account,
  client,
}, testInfo) => {
  const email = `layout-${randomUUID()}@example.test`;
  await inviteMember(account, email);
  const user = await client(account);
  const held = await holdResponse(user.page, "**/api/auth/organization/list-invitations?**");
  const results = user.page.locator('[data-slot="table-results"]');
  let loading: Geometry;
  try {
    const since = user.events.length;
    await user.page.goto(
      `/settings/organization/invitations?workspaceId=${account.organizationId}`,
    );
    await user.waitForEvent(
      since,
      (event) => event.type === "ready",
      "The real authenticated WebSocket completes its ready handshake",
    );
    await held.ready;
    await expect(
      results.locator('[data-slot="skeleton"]').filter({ visible: true }).first(),
    ).toBeVisible();
    const table = user.page.getByRole("table", { name: "Invitations" });
    await expect(table).toBeVisible();
    await expectSkeletonCells(table);
    const sortButtons = table.getByRole("columnheader").getByRole("button");
    await expect(sortButtons).not.toHaveCount(0);
    for (const button of await sortButtons.all()) await expect(button).toBeDisabled();
    // Measure the held frame 700 ms into the held request.
    await user.page.waitForTimeout(700);
    await painted(user.page);
    loading = await geometry(results);
  } finally {
    await held.close();
  }
  const table = user.page.getByRole("table", { name: "Invitations", exact: true });
  await expect(table.getByText(email, { exact: true })).toBeVisible();
  await expect(results.locator('[data-slot="skeleton"]')).toHaveCount(0);
  await expect(table.getByRole("button", { name: `Cancel invitation to ${email}` })).toBeAttached();
  // The invitation table restores sorting after initial loading.
  await expect(
    user.page.getByText(
      /Reconnecting to live updates|Live updates disconnected|some data failed to refresh/,
    ),
  ).toHaveCount(0);
  await expect(
    table.getByRole("columnheader").getByRole("button", { name: "Email" }),
  ).toBeEnabled();
  await painted(user.page);
  const loaded = await geometry(results);
  await report(testInfo, loading, loaded, [
    {
      name: "Sortable invitation headers retain their loading geometry",
      passed: stableHeaders(loading, loaded),
    },
    {
      name: "Action buttons do not change the first loaded row height",
      passed:
        !!loading.rows[0] &&
        !!loaded.rows[0] &&
        close(loading.rows[0].height, loaded.rows[0].height),
    },
    {
      name: "The first action row stays at the skeleton row position",
      passed: !!loading.rows[0] && !!loaded.rows[0] && close(loading.rows[0].y, loaded.rows[0].y),
    },
  ]);
});
