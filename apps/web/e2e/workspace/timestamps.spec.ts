import { createContactRecord } from "../../../server/integration/test-support/contacts";
import { test } from "../test-support/workspace-fixtures";
import { parallelSteps } from "./viewports";
import { expect } from "@playwright/test";
import { z } from "zod";

// Each date has its own contact and browser contexts, so the dates run side by side.
test("local input survives UTC storage and another viewer's zone in winter and summer", async ({
  account,
  browser,
  baseURL,
}) => {
  const dates = [
    ["2026-01-15", "21", "Jan 16"],
    ["2026-07-15", "20", "Jul 16"],
  ] as const;
  // Both contacts exist before any page opens, so neither arrives live.
  const contacts = new Map<string, { entityId: string }>();
  for (const [date] of dates)
    contacts.set(
      date,
      await createContactRecord(account, {
        action: "createContact",
        displayName: `Time zone customer ${date}`,
      }),
    );
  await parallelSteps(
    dates.map(([date, utcHour, tokyoDate]) => [
      `local input survives UTC storage and another viewer's zone on ${date}`,
      async () => {
        const customer = `Time zone customer ${date}`;
        const contact = contacts.get(date)!;
        const instant = `${date}T${utcHour}:00:00.000Z`;
        const summary = `4 PM Eastern on ${date}`;
        const context = await browser.newContext({
          baseURL,
          storageState: account.state,
          timezoneId: "America/New_York",
        });
        try {
          const page = await context.newPage();
          await page.clock.setFixedTime(new Date(`${date}T23:00:00Z`));
          await page.goto(`/interactions?workspaceId=${account.organizationId}`);
          await page.getByRole("button", { name: "New interaction", exact: true }).click();
          const dialog = page.getByRole("dialog", { name: "New interaction", exact: true });
          await dialog.getByRole("combobox", { name: "Contact", exact: true }).click();
          await page.getByRole("option", { name: customer, exact: true }).click();
          await dialog.getByLabel("Occurred at", { exact: true }).fill(`${date}T16:00`);
          await dialog.getByLabel("Summary", { exact: true }).fill(summary);
          await dialog.getByRole("button", { name: "Create interaction", exact: true }).click();
          await expect(dialog).toHaveCount(0);

          const stored = await account.request.get("/api/v1/context/interactions", {
            params: { organizationId: account.organizationId, contactEntityId: contact.entityId },
          });
          expect(stored.ok()).toBe(true);
          const result = z
            .object({ data: z.array(z.object({ occurredAt: z.string(), summary: z.string() })) })
            .parse(await stored.json());
          expect(result.data).toEqual([expect.objectContaining({ occurredAt: instant, summary })]);

          const timeline = `/interactions?workspaceId=${account.organizationId}&section=timeline`;
          await page.goto(timeline);
          const row = page.getByRole("listitem").filter({ hasText: summary });
          await expect(row.locator("time")).toHaveText(/4:00 PM$/);
          await expect(row.locator("time")).toHaveAttribute("datetime", instant);

          const tokyo = await browser.newContext({
            baseURL,
            storageState: account.state,
            timezoneId: "Asia/Tokyo",
          });
          try {
            const other = await tokyo.newPage();
            await other.clock.setFixedTime(new Date(`${date}T23:00:00Z`));
            await other.goto(timeline);
            const otherTime = other
              .getByRole("listitem")
              .filter({ hasText: summary })
              .locator("time");
            await expect(otherTime).toHaveText(
              `${tokyoDate}, ${utcHour === "21" ? "6" : "5"}:00 AM`,
            );
            await expect(otherTime).toHaveAttribute("datetime", instant);
          } finally {
            await tokyo.close();
          }
        } finally {
          await context.close();
        }
      },
    ]),
  );
});
