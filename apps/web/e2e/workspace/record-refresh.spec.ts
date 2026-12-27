import { result } from "../../../server/integration/test-support/api";
import {
  createContactRecord,
  writeContactRecord,
} from "../../../server/integration/test-support/contacts";
import { visit } from "../test-support/fixtures";
import { test } from "../test-support/workspace-fixtures";
import { expect } from "@playwright/test";

test("a failed contact refresh keeps cached data until access is lost", async ({
  account,
  client,
}) => {
  const displayName = "Private contact";
  const notes = "Private contact context";
  const saved = await createContactRecord(account, {
    action: "createContact",
    displayName,
    notes,
  });
  const refresh = async (givenName: string) =>
    result(
      await writeContactRecord(account, {
        action: "updateContact",
        entityId: saved.entityId,
        displayName,
        givenName,
        notes,
      }),
    );
  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/contacts", { section: "people", recordId: saved.entityId });
  const detail = page.getByRole("dialog", { name: "Contact", exact: true });
  const heading = detail.getByRole("heading", { name: displayName, exact: true });
  await expect(heading).toBeVisible();
  await expect(detail.getByText(notes, { exact: true })).toBeVisible();
  let status = 500;
  await page.route(
    (url) => url.pathname === "/api/v1/contacts/record",
    (route) =>
      status === 200
        ? route.continue()
        : route.fulfill({
            status,
            json: {
              success: false,
              error: {
                code: status === 403 ? "FORBIDDEN" : "INTERNAL_ERROR",
                message: "Unreviewed private server message",
              },
            },
          }),
  );
  await refresh("First");
  const stale = page.locator("[data-sonner-toast]").filter({ hasText: "Couldn’t refresh contact" });
  await expect(stale).toBeVisible();
  await expect(heading).toBeVisible();
  await expect(detail.getByText(notes, { exact: true })).toBeVisible();
  await expect(page.getByText("Unreviewed private server message")).toHaveCount(0);
  status = 200;
  await stale.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(stale).toHaveCount(0);
  await expect(heading).toBeVisible();
  status = 403;
  await refresh("Second");
  await expect(detail.getByText("Record unavailable", { exact: true })).toBeVisible();
  await expect(heading).toHaveCount(0);
  await expect(detail.getByText(notes, { exact: true })).toHaveCount(0);
  await expect(detail.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
});
