import type { crmWrite } from "@substrate/contracts/crm/input";
import type { InterfacesWrite } from "@substrate/contracts/interfaces/definition";
import type { conversationInput } from "@substrate/contracts/messaging/input";
import type { TablesWrite } from "@substrate/contracts/tables/input";
import type { TasksWrite } from "@substrate/contracts/tasks/input";

import { test } from "../test-support/fixtures";
import { captureScreenshot } from "../test-support/screenshots";
import { expect } from "@playwright/test";
import type { z } from "zod";

type WithoutOrganization<T> = T extends { organizationId: string }
  ? Omit<T, "organizationId">
  : never;
type FixtureInput = WithoutOrganization<
  | TasksWrite
  | TablesWrite
  | InterfacesWrite
  | z.input<typeof crmWrite>
  | z.input<typeof conversationInput>
>;

for (const size of [
  { name: "desktop", viewport: { width: 1440, height: 1000 }, hasTouch: false, isMobile: false },
  { name: "narrow", viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
]) {
  test.describe(`resource management ${size.name}`, () => {
    test.use({ viewport: size.viewport, hasTouch: size.hasTouch, isMobile: size.isMobile });
    test("resource metadata and cleanup actions remain usable with long names", async ({
      account,
      client,
    }) => {
      const write = async (path: string, data: FixtureInput) => {
        const response = await account.request.post(`/api/v1/${path}`, {
          data: { organizationId: account.organizationId, ...data },
        });
        expect(response.ok(), `${path} fixture succeeds`).toBe(true);
        return (await response.json()).data;
      };
      const opened = await client(account);
      const { page } = opened;
      const url = `/settings/organization/conversations?workspaceId=${account.organizationId}`;
      await page.goto(url);
      await expect(page.getByText("No resources", { exact: true })).toBeVisible();
      await captureScreenshot(page, `resources-${size.name}-empty`);
      const enabled = await account.request.patch("/api/v1/organizations/apps", {
        data: {
          organizationId: account.organizationId,
          enabledApps: [
            "messages",
            "contacts",
            "interactions",
            "agents",
            "tasks",
            "crm",
            "tables",
            "interfaces",
          ],
        },
      });
      expect(enabled.ok()).toBe(true);
      const name = "Customer onboarding and implementation · Enterprise accounts";
      await write("tasks/mutations", { action: "createProject", name });
      await write("tasks/mutations", { action: "createProject", name: "Product launch · Q1" });
      await write("crm/mutations", { action: "createAccount", name: "Northstar Labs" });
      await write("tables/mutations", {
        action: "createTable",
        name: "Customer feedback",
        requestId: crypto.randomUUID(),
      });
      await write("interfaces/mutations", {
        action: "createInterface",
        name: "Operations overview",
        requestId: crypto.randomUUID(),
        definition: {
          spec: {
            root: "heading",
            elements: { heading: { type: "Heading", props: { text: "Operations" } } },
          },
        },
      });
      await write("messaging/conversations", {
        kind: "channel",
        name: "product-team",
        private: false,
      });
      await write("messaging/conversations", {
        kind: "channel",
        name: "leadership",
        private: true,
      });
      await page.reload();
      const records =
        size.name === "desktop"
          ? page.getByRole("table", { name: "Organization resources", exact: true })
          : page.getByRole("list", { name: "Organization resources", exact: true });
      await expect(records.getByText("Northstar Labs", { exact: true })).toBeVisible();
      const conversations =
        size.name === "desktop"
          ? page.getByRole("table", { name: "Channels and group messages", exact: true })
          : page.getByRole("list", { name: "Channels and group messages", exact: true });
      await expect(conversations.getByText("leadership", { exact: true })).toBeVisible();
      const archive = page.getByRole("button", { name: `Archive ${name}`, exact: true });
      await archive.focus();
      await page.keyboard.press("Escape");
      await captureScreenshot(page, `resources-${size.name}-populated`);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      ).toBe(true);
      await archive.click();
      const dialog = page.getByRole("dialog", { name: `Archive ${name}?`, exact: true });
      await expect(dialog).toBeVisible();
      await captureScreenshot(page, `resources-${size.name}-archive-confirmation`);
      await dialog.getByRole("button", { name: "Archive", exact: true }).click();
      await expect(dialog).toHaveCount(0);
      const remove = page.getByRole("button", { name: `Delete ${name}`, exact: true });
      await remove.focus();
      await remove.click();
      const deletion = page.getByRole("dialog", { name: `Delete ${name}?`, exact: true });
      await expect(deletion).toBeVisible();
      await captureScreenshot(page, `resources-${size.name}-delete-confirmation`);
      await deletion.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(deletion).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: `Restore ${name}`, exact: true }),
      ).toBeVisible();
    });
  });
}
