import { result } from "../../../server/integration/test-support/api";
import { createCrm, readCrm, writeCrm } from "../../../server/integration/test-support/crm";
import { callTool, claimTurn, createAgent, finishTurn } from "../test-support/agents/agent-work";
import { seedCalendar } from "../test-support/calendar";
import { isolateContext, post, test, visit, type Actor } from "../test-support/fixtures";
import { captureScreenshot } from "../test-support/screenshots";
import { project } from "../test-support/tasks";
import { expect, type Locator, type Page } from "@playwright/test";

const driveFile = "https://drive.google.com/file/d/release-review/view?usp=sharing#details";
const driveFolder = "https://drive.google.com/drive/u/0/folders/release-assets?usp=drive_link";
const design = "https://www.reddit.com/r/release/comments/abc/launch";
const description = `Release files\n\n${driveFile}\n\nDesign review: ${design}`;

async function theme(page: Page, name: string, mode: "light" | "dark") {
  await page.getByRole("button", { name: `Signed in as ${name}`, exact: true }).click();
  await page.getByLabel(mode === "dark" ? "Dark" : "Light", { exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page.locator("html")).toHaveClass(new RegExp(mode));
}

async function loadedIcon(icon: Locator) {
  await expect(icon).toHaveCount(1);
  await expect(icon).toHaveJSProperty("complete", true);
  await expect(icon).not.toHaveJSProperty("naturalWidth", 0);
}

async function preview(scope: Locator, href: string) {
  const link = scope.locator(`a[href="${href}"]`).first();
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute("target", "_blank");
  const item = scope.locator('[data-slot="item"]').filter({
    has: scope.page().locator(`a[href="${href}"]`),
  });
  await loadedIcon(item.locator("img:visible"));
}

async function discussion(actor: Actor, entityId: string) {
  const source = await post<{ conversationId: string }>(actor, "context/discussion", {
    organizationId: actor.organizationId,
    entityId,
  });
  await post(actor, "messaging/messages", {
    conversationId: source.conversationId,
    body: `Shared release folder: ${driveFolder}`,
  });
}

test("task board opens branded description links and discussion sources in both themes", async ({
  account,
  client,
}) => {
  const work = await project(account);
  const task = await post<{ id: string }>(account, "tasks/mutations", {
    action: "createTask",
    organizationId: account.organizationId,
    projectEntityId: work.entityId,
    title: "Review release assets",
    description,
  });
  await discussion(account, task.id);
  const user = await client(account);
  const { page } = user;
  isolateContext(page);
  await visit(user, undefined, "/tasks", { projectId: work.entityId });
  await page.getByRole("radio", { name: "Board", exact: true }).click();
  const board = page.getByRole("region", { name: "Task board", exact: true });
  await expect(
    board.getByRole("button", { name: "Open Review release assets", exact: true }),
  ).toBeVisible();
  await captureScreenshot(page, "links-task-board");
  await board.getByRole("button", { name: "Open Review release assets", exact: true }).click();
  const detail = page.getByRole("region", { name: "Task details", exact: true });
  for (const mode of ["dark", "light"] as const) {
    await theme(page, account.name, mode);
    await preview(detail, driveFile);
    await loadedIcon(detail.locator(`a[href="${design}"] img:visible`));
    await captureScreenshot(page, `links-task-detail-${mode}`);
    await detail.getByRole("button", { name: "Shared links", exact: true }).click();
    const sheet = page.getByRole("dialog", { name: "Shared links", exact: true });
    await preview(sheet, driveFolder);
    await captureScreenshot(page, `links-task-shared-${mode}`);
    await page.keyboard.press("Escape");
  }
});

test("contacts, companies and CRM pipeline details reuse branded links in both themes", async ({
  account,
  client,
}) => {
  const company = await createCrm(account, {
    action: "createCompany",
    name: "Northstar release",
    website: driveFolder,
    summary: description,
  });
  const contact = await createCrm(account, {
    action: "createContact",
    displayName: "Jordan Lee",
    notes: description,
  });
  const added = await writeCrm(account, {
    action: "addUrl",
    contactEntityId: contact.entityId,
    label: "Shared assets",
    url: driveFolder,
  });
  expect(added.ok()).toBe(true);
  const stages = await result<{ id: string }[]>(await readCrm(account, "pipeline"));
  const deal = await createCrm(account, {
    action: "createDeal",
    title: "Northstar launch",
    companyEntityId: company.entityId,
    contactEntityIds: [contact.entityId],
    stageId: stages[0]!.id,
    summary: description,
  });
  for (const entityId of [company.entityId, contact.entityId, deal.entityId])
    await discussion(account, entityId);
  const user = await client(account);
  const { page } = user;
  isolateContext(page);
  for (const record of [
    { path: "/contacts", section: "people", id: contact.entityId, kind: "Contact" },
    { path: "/contacts", section: "companies", id: company.entityId, kind: "Company" },
    { path: "/crm", section: "deals", id: deal.entityId, kind: "Deal" },
  ]) {
    await visit(user, undefined, record.path, { section: record.section, recordId: record.id });
    const detail = page.getByRole("dialog", { name: record.kind, exact: true });
    for (const mode of ["dark", "light"] as const) {
      await theme(page, account.name, mode);
      await preview(detail, driveFile);
      await loadedIcon(detail.locator(`a[href="${design}"] img:visible`));
      if (record.kind !== "Deal") {
        await loadedIcon(detail.locator(`a[href="${driveFolder}"] img:visible`).first());
        const website = detail.locator(`a[href="${driveFolder}"]`).first();
        expect(
          await website.evaluate((element) => {
            const panel = element.closest('[role="dialog"]')!;
            return element.getBoundingClientRect().right <= panel.getBoundingClientRect().right;
          }),
        ).toBe(true);
      }
      await captureScreenshot(page, `links-${record.kind.toLowerCase()}-${mode}`);
      await detail.getByRole("button", { name: "Shared links", exact: true }).click();
      const sheet = page.getByRole("dialog", { name: "Shared links", exact: true });
      await preview(sheet, driveFolder);
      await captureScreenshot(page, `links-${record.kind.toLowerCase()}-shared-${mode}`);
      await page.keyboard.press("Escape");
    }
  }
  await visit(user, undefined, "/crm", { section: "deals" });
  await expect(page.getByRole("link", { name: /Northstar launch/ })).toBeVisible();
  await captureScreenshot(page, "links-crm-pipeline");
  await page.getByRole("link", { name: /Northstar launch/ }).click();
  await preview(page.getByRole("dialog", { name: "Deal", exact: true }), driveFile);
  const interaction = await createCrm(account, {
    action: "createInteraction",
    participants: [contact.entityId],
    kind: "call",
    occurredAt: new Date().toISOString(),
    summary: description,
  });
  await visit(user, undefined, "/interactions", { record: interaction.entityId });
  const notes = page.getByRole("dialog", { name: "Interaction", exact: true });
  for (const mode of ["dark", "light"] as const) {
    await theme(page, account.name, mode);
    await preview(notes, driveFile);
    await loadedIcon(notes.locator(`a[href="${design}"] img:visible`));
    await captureScreenshot(page, `links-interaction-${mode}`);
  }
});

test("Tables URL cells and Interfaces links show Drive marks and keep destinations", async ({
  account,
  client,
}) => {
  const enabled = await account.request.patch("/api/v1/organizations/apps", {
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
        "interfaces",
      ],
    },
  });
  expect(enabled.ok()).toBe(true);
  const column = crypto.randomUUID();
  const table = await result<{ entityId: string }>(
    await account.request.post("/api/v1/tables/mutations", {
      data: {
        organizationId: account.organizationId,
        action: "createTable",
        requestId: crypto.randomUUID(),
        name: "Release assets",
        columns: [{ id: column, name: "Drive folder", type: "url" }],
      },
    }),
  );
  await result(
    await account.request.post("/api/v1/tables/mutations", {
      data: {
        organizationId: account.organizationId,
        action: "mutateRows",
        tableId: table.entityId,
        requestId: crypto.randomUUID(),
        expectedSchemaVersion: 1,
        mutations: [{ action: "create", values: { [column]: driveFolder } }],
      },
    }),
  );
  const app = await result<{ entityId: string }>(
    await account.request.post("/api/v1/interfaces/mutations", {
      data: {
        organizationId: account.organizationId,
        action: "createInterface",
        requestId: crypto.randomUUID(),
        name: "Release resources",
        definition: {
          spec: {
            root: "resources",
            elements: {
              resources: {
                type: "Link",
                props: { href: driveFolder, label: "Open release assets in Google Drive" },
              },
            },
          },
        },
      },
    }),
  );
  const user = await client(account);
  const { page } = user;
  isolateContext(page);
  for (const surface of [
    { path: "/tables", search: { tableId: table.entityId }, name: "tables" },
    { path: "/interfaces", search: { interfaceId: app.entityId }, name: "interfaces" },
  ]) {
    await visit(user, undefined, surface.path, surface.search);
    for (const mode of ["dark", "light"] as const) {
      await theme(page, account.name, mode);
      const link = page.locator(`a[href="${driveFolder}"]`).first();
      await expect(link).toBeVisible();
      await expect(link).toHaveAttribute("target", "_blank");
      await loadedIcon(link.locator("img:visible"));
      await captureScreenshot(page, `links-${surface.name}-${mode}`);
    }
  }
  await page
    .context()
    .route("https://drive.google.com/**", (route) =>
      route.fulfill({ contentType: "text/plain", body: "External navigation captured by test." }),
    );
  const opened = page.waitForEvent("popup");
  await page.locator(`a[href="${driveFolder}"]`).first().click();
  const external = await opened;
  await expect(external).toHaveURL(driveFolder);
  await external.close();
});

test("agent messages and their shared links render Drive previews in both themes", async ({
  account,
  client,
}) => {
  const agent = await createAgent(account, "Release assistant");
  const dm = await post<{ id: string }>(account, "messaging/conversations", {
    kind: "agent_dm",
    agentIds: [agent.id],
  });
  const source = await post<{ id: string }>(account, "messaging/messages", {
    conversationId: dm.id,
    body: "Find the release files",
  });
  const turn = await claimTurn(account, agent, {
    ...source,
    conversationId: dm.id,
    threadId: null,
  });
  await callTool(account, turn, "reply", { body: description });
  await finishTurn(account, turn, { status: "completed", outcome: "replied" });
  const user = await client(account);
  const { page } = user;
  isolateContext(page);
  await visit(user, undefined, "/agents", { agentId: agent.id, view: "messages" });
  for (const mode of ["dark", "light"] as const) {
    await theme(page, account.name, mode);
    const message = page.getByRole("article").filter({ hasText: "Release files" });
    await preview(message, driveFile);
    await captureScreenshot(page, `links-agent-messages-${mode}`);
    await page.getByRole("button", { name: "Shared links", exact: true }).click();
    const sheet = page.getByRole("dialog", { name: "Shared links", exact: true });
    await preview(sheet, driveFile);
    await captureScreenshot(page, `links-agent-shared-${mode}`);
    await page.keyboard.press("Escape");
  }
});

test("calendar descriptions, locations and meeting links use brand marks in both themes", async ({
  account,
  client,
}) => {
  const enabled = await account.request.patch("/api/v1/organizations/apps", {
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
  expect(enabled.ok()).toBe(true);
  const event = await seedCalendar(account, [], true);
  const user = await client(account);
  const { page } = user;
  isolateContext(page);
  await visit(user, undefined, "/calendar", { date: "2020-01-15", eventId: event.eventId });
  const panel = page.getByRole("dialog", { name: "Event", exact: true });
  for (const mode of ["dark", "light"] as const) {
    await theme(page, account.name, mode);
    await preview(panel, driveFile);
    // The seeded location is a Figma link, which is no longer a recognized brand (7d4506d0),
    // so it stays a plain link with no brand mark.
    const location = panel.locator('a[href="https://www.figma.com/design/release/Launch"]');
    await expect(location.first()).toBeVisible();
    await expect(location.locator("img")).toHaveCount(0);
    await loadedIcon(panel.locator('a[href="https://meet.google.com/abc-defg-hij"] img:visible'));
    await captureScreenshot(page, `links-calendar-${mode}`);
  }
});
