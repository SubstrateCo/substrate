import { coreAppIds } from "@substrate/contracts/apps";

import { result } from "../../../../server/integration/test-support/api";
import { createCrm, readCrm } from "../../../../server/integration/test-support/crm";
import { post, type Client } from "../../test-support/fixtures";
import { project } from "../../test-support/tasks";
import { test } from "../../test-support/workspace-fixtures";
import { atEachViewport, phoneAndDesktop } from "../viewports";
import { expect, type APIResponse, type Locator, type Page, type TestInfo } from "@playwright/test";

const phase = process.env.LAYOUT_SHIFT_AUDIT_PHASE ?? "after";

async function holdSection(
  page: Page,
  entityId: string,
  path: string,
  group?: "structure" | "links",
) {
  const release = Promise.withResolvers<void>();
  const responses: APIResponse[] = [];
  const errors: string[] = [];
  let delivered = 0;
  await page.route(
    (url) =>
      url.pathname === path &&
      url.searchParams.get("entityId") === entityId &&
      (!group || url.searchParams.get("group") === group),
    async (route) => {
      try {
        const response = await route.fetch({ timeout: 30_000 });
        responses.push(response);
        await release.promise;
        await route.fulfill({ response });
        delivered++;
      } catch (error) {
        // Realtime refresh can cancel a superseded request while its response is held.
        // Do not leave a rejected route-handler promise running after the test.
        errors.push(error instanceof Error ? error.message : String(error));
      }
    },
  );
  return {
    path,
    group,
    errors,
    received: async () => {
      await expect
        .poll(() => responses.length, {
          timeout: 30_000,
          message: `The real ${group ?? path} section response arrives`,
        })
        .toBeGreaterThan(0);
      return responses[0]!;
    },
    release: () => release.resolve(),
    delivered: async () => {
      await expect
        .poll(() => delivered, {
          timeout: 30_000,
          message: `A live ${group ?? path} request receives its held response`,
        })
        .toBeGreaterThan(0);
    },
  };
}

async function drain(
  page: Page,
  testInfo: TestInfo,
  held: Awaited<ReturnType<typeof holdSection>>[],
) {
  for (const section of held) section.release();
  // Wait for active handlers instead of marking their routes handled underneath fulfill().
  await page.unrouteAll({ behavior: "wait" });
  await testInfo.attach("held-record-responses", {
    contentType: "application/json",
    body: JSON.stringify(
      held.map(({ path, group, errors }) => ({ path, group, errors })),
      null,
      2,
    ),
  });
}

async function navigate(user: Client, pathname: string, params: Record<string, string>) {
  const search = new URLSearchParams({ workspaceId: user.actor.organizationId, ...params });
  const since = user.events.length;
  const response = await user.page.goto(`${pathname}?${search}`, {
    waitUntil: "domcontentloaded",
    timeout: 30_000,
  });
  expect(response?.ok(), "The workspace document loads").toBe(true);
  await expect
    .poll(() => user.events.slice(since).some((event) => event.type === "ready"), {
      timeout: 30_000,
      message: "The authenticated workspace WebSocket becomes ready",
    })
    .toBe(true);
  // Deliberately do not wait for refresh quiet: the section requests are held by this test.
}

async function expectPendingRecord(root: Locator, name: string) {
  await expect(
    root.getByRole("status", { name: /^Loading (tasks?|compan(?:y|ies)|record)$/ }),
  ).toBeVisible({ timeout: 30_000 });
  await expect(root.getByRole("heading", { name, exact: true })).toHaveCount(0);
  for (const title of ["Structure", "Linked records", "Follow-ups", "Discussion"])
    await expect(root.getByRole("heading", { name: title, exact: true })).toHaveCount(0);
}

async function anchors(root: Locator, titles: string[]) {
  const rootTop = await root.evaluate((node) => node.getBoundingClientRect().top);
  const positions: Record<string, number> = {};
  for (const title of titles)
    positions[title] = await root
      .getByRole("heading", { name: title, exact: true })
      .evaluate((node, top) => node.getBoundingClientRect().top - top, rootTop);
  return positions;
}

async function compare(
  testInfo: TestInfo,
  name: string,
  before: Record<string, number>,
  after: Record<string, number>,
) {
  await testInfo.attach(name, {
    body: JSON.stringify({ phase, test: testInfo.titlePath, before, after }, null, 2),
    contentType: "application/json",
  });
  if (phase !== "before")
    for (const title of Object.keys(before))
      expect(
        Math.abs(after[title]! - before[title]!),
        `${name}: ${title} downstream drift in CSS pixels`,
      ).toBeLessThanOrEqual(1);
}

async function painted(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
  });
}

// A 700 ms window: assertions after it would catch a timeout fallback or a late move that
// two frames could miss.
async function observe(page: Page) {
  await page.waitForTimeout(700);
  await painted(page);
}

test.beforeEach(async ({ account }) => {
  const enabled = await account.request.patch("/api/v1/organizations/apps", {
    data: {
      organizationId: account.organizationId,
      enabledApps: [...coreAppIds, "tasks", "crm"],
    },
  });
  expect(enabled.ok(), "The isolated workspace enables the record apps").toBe(true);
});

test("task body waits for linked records and paints its discussion in the final position", async ({
  account,
  client,
}, testInfo) => {
  // Seed every viewport's records before any page opens, so none arrive live.
  const seeds = new Map<
    number,
    { created: { entityId: string }; name: string; task: { id: string } }
  >();
  for (const viewport of phoneAndDesktop) {
    const created = await project(account);
    const name = `Task with no linked records at ${viewport.width}px`;
    const task = await post<{ id: string }>(account, "tasks/mutations", {
      action: "createTask",
      organizationId: account.organizationId,
      projectEntityId: created.entityId,
      title: name,
    });
    seeds.set(viewport.width, { created, name, task });
  }
  await atEachViewport("record section layout", async (viewport) => {
    const { created, name, task } = seeds.get(viewport.width)!;
    const viewer = await client(account);
    const { page } = viewer;
    await page.setViewportSize(viewport);
    const links = await holdSection(page, task.id, "/api/v1/context/related", "links");
    try {
      await navigate(viewer, "/tasks", { projectId: created.entityId, taskId: task.id });
      const response = await result<{ links: { items: unknown[] } }>(await links.received());
      expect(response.links.items, "The task really has no contextual links").toEqual([]);
      const root = page.locator("body");
      await expectPendingRecord(root, name);
      await observe(page);
      await expectPendingRecord(root, name);
      links.release();
      await links.delivered();
      const detail = page.getByRole("region", { name: "Task details", exact: true });
      await expect(detail.getByRole("heading", { name, exact: true })).toBeVisible({
        timeout: 30_000,
      });
      await expect(detail.getByText("No linked tasks", { exact: true })).toBeVisible();
      await expect(
        detail.getByText("No linked records you can access", { exact: true }),
      ).toBeVisible();
      await expect(detail.getByRole("heading", { name: "Discussion", exact: true })).toBeAttached();
      await painted(page);
      const before = await anchors(detail, ["Discussion"]);
      await observe(page);
      await compare(testInfo, "task-complete-frame", before, await anchors(detail, ["Discussion"]));
    } finally {
      await drain(page, testInfo, [links]);
    }
  });
});

for (const populated of [false, true]) {
  test(`${populated ? "deal-linked" : "empty direct"} company waits for both related pages before its full frame`, async ({
    account,
    client,
  }, testInfo) => {
    // Seed every viewport's records before any page opens, so none arrive live.
    const seeds = new Map<
      number,
      {
        name: string;
        company: { entityId: string };
        deal: { entityId: string } | undefined;
        dealTitle: string;
      }
    >();
    for (const viewport of phoneAndDesktop) {
      const name = `${populated ? "Company with a linked deal" : "Company with empty record sections"} at ${viewport.width}px`;
      const company = await createCrm(account, { action: "createCompany", name });
      let deal: { entityId: string } | undefined;
      const dealTitle = `Open the linked company at ${viewport.width}px`;
      if (populated) {
        const stages = await result<{ id: string }[]>(await readCrm(account, "pipeline"));
        expect(stages.length, "The workspace has a real deal pipeline").toBeGreaterThan(0);
        deal = await createCrm(account, {
          action: "createDeal",
          title: dealTitle,
          companyEntityId: company.entityId,
          stageId: stages[0]!.id,
        });
      }
      seeds.set(viewport.width, { name, company, deal, dealTitle });
    }
    await atEachViewport("record section layout", async (viewport) => {
      const { name, company, deal, dealTitle } = seeds.get(viewport.width)!;
      const viewer = await client(account);
      const { page } = viewer;
      await page.setViewportSize(viewport);
      const structure = await holdSection(
        page,
        company.entityId,
        "/api/v1/context/related",
        "structure",
      );
      const links = await holdSection(page, company.entityId, "/api/v1/context/related", "links");
      const followUps = await holdSection(page, company.entityId, "/api/v1/crm/follow-ups");
      try {
        if (deal) {
          await navigate(viewer, "/crm", { section: "deals", recordId: deal.entityId });
          await page.getByRole("link", { name, exact: true }).click({ timeout: 30_000 });
        } else {
          await navigate(viewer, "/contacts", {
            section: "companies",
            recordId: company.entityId,
          });
        }
        const sheet = page.getByRole("dialog", { name: "Company", exact: true });
        const [structural, contextual] = await Promise.all([
          structure
            .received()
            .then(result<{ structure: { items: { entityId: string; title: string }[] } }>),
          links.received().then(result<{ links: { items: unknown[] } }>),
        ]);
        if (deal)
          expect(
            structural.structure.items,
            "The deal is a real structural neighbor",
          ).toMatchObject([{ entityId: deal.entityId, title: dealTitle }]);
        else
          expect(structural.structure.items, "The independent company has no neighbors").toEqual(
            [],
          );
        expect(contextual.links.items, "There are no contextual links").toEqual([]);
        await expectPendingRecord(sheet, name);
        await observe(page);
        structure.release();
        await structure.delivered();
        // One completed first page must not expose a partial body while the other is pending.
        await expectPendingRecord(sheet, name);
        await observe(page);
        links.release();
        await links.delivered();
        await expect(sheet.getByRole("heading", { name, exact: true })).toBeVisible({
          timeout: 30_000,
        });
        await expect(
          sheet.getByText("No linked records you can access", { exact: true }),
        ).toBeVisible();
        if (deal) {
          const section = sheet.getByRole("region", { name: "Structure", exact: true });
          await expect(section.getByRole("link", { name: dealTitle, exact: true })).toBeVisible();
        } else {
          await expect(sheet.getByRole("heading", { name: "Structure", exact: true })).toHaveCount(
            0,
          );
        }
        const followUpData = await result<{ tasks: unknown[]; nextAction: unknown }>(
          await followUps.received(),
        );
        expect(followUpData.tasks, "The company has no follow-up tasks").toEqual([]);
        expect(followUpData.nextAction, "There is no scheduled next action").toBeNull();
        await expect(
          sheet.getByRole("status", { name: "Loading follow-ups", exact: true }),
        ).toBeVisible();
        await expect(
          sheet.getByRole("heading", { name: "Customer interactions", exact: true }),
        ).toBeAttached();
        await painted(page);
        const titles = ["Follow-ups", "Customer interactions"];
        const before = await anchors(sheet, titles);
        await observe(page);
        followUps.release();
        await followUps.delivered();
        await expect(
          sheet.getByText("No scheduled next action you can read", { exact: true }),
        ).toBeVisible();
        await observe(page);
        await compare(testInfo, "company-complete-frame", before, await anchors(sheet, titles));
        if (deal)
          await expect(
            sheet
              .getByRole("region", { name: "Structure", exact: true })
              .getByRole("link", { name: dealTitle, exact: true }),
          ).toHaveCount(1);
      } finally {
        await drain(page, testInfo, [structure, links, followUps]);
      }
    });
  });
}
