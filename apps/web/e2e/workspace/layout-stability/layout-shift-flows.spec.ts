import { coreAppIds } from "@substrate/contracts/apps";

import { result } from "../../../../server/integration/test-support/api";
import { createCrm, readCrm } from "../../../../server/integration/test-support/crm";
import { selectCrmOption } from "../../test-support/crm";
import { conversation, post, send, type Client } from "../../test-support/fixtures";
import {
  startLayoutShiftAudit,
  type AuditCoverage,
} from "../../test-support/measurement/layout-shifts";
import { project, select } from "../../test-support/tasks";
import { test as base } from "../../test-support/workspace-fixtures";
import { expect } from "@playwright/test";
import { z } from "zod";

interface AuditedClient extends Client {
  audit: Awaited<ReturnType<typeof startLayoutShiftAudit>>;
  coverage: AuditCoverage;
}

const test = base.extend<{ audited: AuditedClient }>({
  audited: async ({ account, client }, use, testInfo) => {
    const user = await client(account);
    user.page.setDefaultNavigationTimeout(60_000);
    user.page.setDefaultTimeout(15_000);
    const audit = await startLayoutShiftAudit(user.page);
    const coverage: AuditCoverage = {
      route: testInfo.title,
      readiness: false,
      interaction: "not reached",
      complete: false,
      error: null,
    };
    try {
      const enabled = await account.request.patch("/api/v1/organizations/apps", {
        data: {
          organizationId: account.organizationId,
          enabledApps: [...coreAppIds, "tasks", "crm", "tables"],
        },
      });
      expect(enabled.ok(), "The isolated workspace enables the audited apps").toBe(true);
      await use({ ...user, audit, coverage });
    } finally {
      coverage.complete = testInfo.status === "passed";
      coverage.error =
        testInfo.errors
          .map((error) => error.message ?? error.value ?? "Unknown test error")
          .join("\n") || null;
      await audit.attach(testInfo, coverage);
    }
  },
});

test.skip(
  !["before", "after"].includes(process.env.LAYOUT_SHIFT_AUDIT_PHASE ?? ""),
  "Opt in with LAYOUT_SHIFT_AUDIT_PHASE=before or after",
);
test.describe.configure({ timeout: 180_000 });

async function visit(
  user: AuditedClient,
  conversationId?: string,
  pathname = "/messages",
  params: Record<string, string> = {},
) {
  const search = new URLSearchParams({ workspaceId: user.actor.organizationId, ...params });
  if (conversationId) search.set("conversationId", conversationId);
  const since = user.events.length;
  const response = await user.page.goto(`${pathname}?${search}`, { waitUntil: "domcontentloaded" });
  expect(response?.ok(), "The cold-load page document succeeds").toBe(true);
  await expect
    .poll(() => user.events.slice(since).some((event) => event.type === "ready"), {
      timeout: 30_000,
      message: "The real authenticated WebSocket becomes ready under cold-network throttling",
    })
    .toBe(true);
}

async function loaded(user: AuditedClient) {
  await user.audit.settle();
  user.coverage.readiness = true;
  await user.audit.mark("post-load");
}

async function transition(user: AuditedClient, stage: string, action: () => Promise<void>) {
  await test.step(stage, async () => {
    user.coverage.interaction = stage;
    await user.audit.mark(stage);
    await action();
    await user.audit.settle();
  });
}

for (const viewport of [
  { name: "mobile", width: 390, height: 844 },
  { name: "desktop", width: 1440, height: 900 },
]) {
  test.describe(`populated layout shift flows ${viewport.name}`, () => {
    test.use({
      viewport: { width: viewport.width, height: viewport.height },
      hasTouch: viewport.name === "mobile",
      isMobile: viewport.name === "mobile",
    });

    test("messages: send, open thread, reply and close", async ({ account, audited: user }) => {
      const channel = await conversation(account);
      const root = await post<{ id: string }>(account, "messaging/messages", {
        conversationId: channel.id,
        body: "Review the populated layout audit launch plan.",
      });
      await post(account, "messaging/messages", {
        conversationId: channel.id,
        threadId: root.id,
        body: "The initial thread checklist is ready.",
      });
      const { page } = user;
      await visit(user, channel.id);
      const log = page.getByRole("log", { name: "Messages", exact: true });
      await expect(
        log.getByText("Review the populated layout audit launch plan.", { exact: true }),
      ).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole("textbox", { name: /^Message / })).toBeVisible();
      await loaded(user);

      await transition(user, "interaction: send channel message", async () => {
        await send(page, "The layout audit release notes are ready to review.");
        await expect(
          log.getByText("The layout audit release notes are ready to review.", { exact: true }),
        ).toBeVisible({ timeout: 30_000 });
      });
      const thread = page.getByRole("complementary", { name: "Thread", exact: true });
      await transition(user, "interaction: open populated thread", async () => {
        const row = log
          .getByRole("article")
          .filter({ hasText: "Review the populated layout audit launch plan." });
        await row.getByRole("button", { name: /^1 reply/ }).click();
        await expect(
          thread.getByText("The initial thread checklist is ready.", { exact: true }),
        ).toBeVisible({ timeout: 30_000 });
        await expect(
          thread.getByRole("textbox", { name: "Reply in thread", exact: true }),
        ).toBeVisible();
      });
      await transition(user, "interaction: send thread reply", async () => {
        await send(page, "I have checked the release checklist.", "Reply in thread");
        await expect(
          thread.getByText("I have checked the release checklist.", { exact: true }),
        ).toBeVisible({ timeout: 30_000 });
      });
      await transition(user, "interaction: close thread", async () => {
        await thread.getByRole("button", { name: "Close thread", exact: true }).click();
        await expect(thread).toBeHidden();
        await expect(page.getByRole("textbox", { name: /^Message / })).toBeVisible();
      });
    });

    test("tasks: open, edit title and status, switch list and board", async ({
      account,
      audited: user,
    }) => {
      const created = await project(account);
      await post(account, "tasks/mutations", {
        action: "createTask",
        organizationId: account.organizationId,
        projectEntityId: created.entityId,
        title: "Review the layout audit task",
        description: "Confirm the populated project is ready for release.",
      });
      const { page } = user;
      await visit(user, undefined, "/tasks", { projectId: created.entityId });
      const row = page.getByRole("button", { name: /^Not started: Review the layout audit task/ });
      await expect(row).toBeVisible({ timeout: 30_000 });
      await loaded(user);

      const detail = page.getByRole("region", { name: "Task details", exact: true });
      await transition(user, "interaction: open task details", async () => {
        await row.getByText("Review the layout audit task", { exact: true }).click();
        await expect(
          detail.getByRole("heading", { name: "Review the layout audit task", exact: true }),
        ).toBeVisible();
      });
      await transition(user, "interaction: open task editor", async () => {
        await detail.getByRole("button", { name: "Edit task", exact: true }).click();
        await expect(page.getByLabel("Task title", { exact: true })).toHaveValue(
          "Review the layout audit task",
        );
      });
      await transition(user, "interaction: edit and save task status", async () => {
        await page
          .getByLabel("Task title", { exact: true })
          .fill("Review the updated layout audit task");
        await page
          .getByLabel("Task description", { exact: true })
          .fill("The updated checklist includes mobile and desktop release checks.");
        await select(page, "Status", "In progress");
        await page.getByRole("button", { name: "Save", exact: true }).click();
        await expect(
          detail.getByRole("heading", {
            name: "Review the updated layout audit task",
            exact: true,
          }),
        ).toBeVisible({ timeout: 30_000 });
        await expect(detail.getByText("In progress", { exact: true })).toBeVisible();
      });
      await transition(user, "interaction: close task and show board", async () => {
        await page.getByRole("button", { name: "Close task", exact: true }).click();
        await expect(detail).toBeHidden();
        await page.getByRole("radio", { name: "Board", exact: true }).click();
        const board = page.getByRole("region", { name: "Task board", exact: true });
        await expect(
          board.getByRole("button", {
            name: "Open Review the updated layout audit task",
            exact: true,
          }),
        ).toBeVisible();
      });
      await transition(user, "interaction: return to task list", async () => {
        await page.getByRole("radio", { name: "List", exact: true }).click();
        await expect(
          page.getByRole("button", { name: /^In progress: Review the updated layout audit task/ }),
        ).toBeVisible();
      });
    });

    test("CRM: open linked company, edit deal and advance stage", async ({
      account,
      audited: user,
    }) => {
      const company = await createCrm(account, {
        action: "createCompany",
        name: "Layout audit customer",
      });
      const stages = await result<{ id: string; name: string }[]>(
        await readCrm(account, "pipeline"),
      );
      expect(stages.length, "The workspace has stages for advancing a deal").toBeGreaterThan(1);
      const deal = await createCrm(account, {
        action: "createDeal",
        title: "Layout audit workspace rollout",
        companyEntityId: company.entityId,
        stageId: stages[0]!.id,
        summary: "A populated customer rollout.",
        amount: "2500",
        currency: "USD",
      });
      const { page } = user;
      await visit(user, undefined, "/crm", { section: "deals", recordId: deal.entityId });
      await expect(
        page.getByRole("heading", { name: "Layout audit workspace rollout", exact: true }),
      ).toBeVisible({ timeout: 30_000 });
      await loaded(user);

      await transition(user, "interaction: open linked company", async () => {
        await page.getByRole("link", { name: "Layout audit customer", exact: true }).click();
        const companySheet = page.getByRole("dialog", { name: "Company", exact: true });
        await expect(
          companySheet.getByRole("heading", { name: "Layout audit customer", exact: true }),
        ).toBeVisible();
      });
      await transition(user, "interaction: close company", async () => {
        await page.keyboard.press("Escape");
        await expect(page.getByRole("dialog", { name: "Company", exact: true })).toBeHidden();
      });
      const editor = page.getByRole("dialog", { name: "Edit deal", exact: true });
      await transition(user, "interaction: open deal editor", async () => {
        await page.getByRole("button", { name: "Edit", exact: true }).click();
        await expect(editor.getByLabel("Title", { exact: true })).toHaveValue(
          "Layout audit workspace rollout",
        );
      });
      await transition(user, "interaction: save edited deal", async () => {
        await editor.getByLabel("Title", { exact: true }).fill("Updated layout audit rollout");
        await editor
          .getByLabel("Summary", { exact: true })
          .fill("Mobile and desktop checks are ready.");
        await editor.getByRole("button", { name: "Save", exact: true }).click();
        await expect(editor).toBeHidden({ timeout: 30_000 });
        await expect(
          page.getByRole("heading", { name: "Updated layout audit rollout", exact: true }),
        ).toBeVisible();
      });
      const move = page.getByRole("dialog", { name: "Move deal", exact: true });
      await transition(user, "interaction: open stage transition", async () => {
        await page.getByRole("button", { name: "More actions", exact: true }).click();
        await page.getByRole("menuitem", { name: "Move deal", exact: true }).click();
        await expect(move).toBeVisible();
      });
      await transition(user, "interaction: advance deal stage", async () => {
        await selectCrmOption(page, "Stage", stages[1]!.name);
        await move.getByRole("button", { name: "Move deal", exact: true }).click();
        await expect(move).toBeHidden({ timeout: 30_000 });
        expect(
          await result(await readCrm(account, "deal", { entityId: deal.entityId })),
        ).toMatchObject({
          deal: { title: "Updated layout audit rollout", stageId: stages[1]!.id },
        });
      });
    });

    test("tables: create row and edit a text cell in a populated table", async ({
      account,
      audited: user,
    }) => {
      const columnId = crypto.randomUUID();
      const created = await account.request.post("/api/v1/tables/mutations", {
        data: {
          action: "createTable",
          organizationId: account.organizationId,
          requestId: crypto.randomUUID(),
          name: "Layout audit release tracker",
          columns: [{ id: columnId, name: "Work item", type: "text", multiline: false }],
        },
      });
      expect(created.ok(), "The populated table fixture is created").toBe(true);
      const { data: table } = z
        .object({ data: z.object({ entityId: z.string() }) })
        .parse(await created.json());
      const seeded = await account.request.post("/api/v1/tables/mutations", {
        data: {
          action: "mutateRows",
          organizationId: account.organizationId,
          tableId: table.entityId,
          requestId: crypto.randomUUID(),
          expectedSchemaVersion: 1,
          mutations: [{ action: "create", values: { [columnId]: "Seeded release review" } }],
        },
      });
      expect(seeded.ok(), "The table starts with a real populated row").toBe(true);
      const { page } = user;
      await visit(user, undefined, "/tables", { tableId: table.entityId });
      await expect(
        page.getByRole("button", { name: "Edit Work item: Seeded release review", exact: true }),
      ).toBeVisible({ timeout: 30_000 });
      await loaded(user);

      await transition(user, "interaction: create table row", async () => {
        await page.getByRole("button", { name: "New row", exact: true }).click();
        await expect(page.getByRole("button", { name: "Open row", exact: true })).toHaveCount(2, {
          timeout: 30_000,
        });
        await expect(
          page.getByRole("button", { name: "Edit Work item: Not set", exact: true }),
        ).toBeVisible();
      });
      await transition(user, "interaction: open cell editor", async () => {
        await page.getByRole("button", { name: "Edit Work item: Not set", exact: true }).click();
        await expect(page.getByLabel("Work item", { exact: true })).toBeVisible();
      });
      await transition(user, "interaction: save text cell", async () => {
        await page
          .getByLabel("Work item", { exact: true })
          .fill("Review mobile and desktop release");
        await page.getByRole("button", { name: "Save value", exact: true }).click();
        await expect(
          page.getByRole("button", {
            name: "Edit Work item: Review mobile and desktop release",
            exact: true,
          }),
        ).toBeVisible({ timeout: 30_000 });
        await expect(
          page.getByRole("button", { name: "Edit Work item: Seeded release review", exact: true }),
        ).toBeVisible();
      });
    });
  });
}
