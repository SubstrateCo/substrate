import { result } from "../../../server/integration/test-support/api";
import { test, visit } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("opening a folder from scoped results and going back restores the view and search boundary", async ({
  account,
  client,
}) => {
  const create = async (name: string, parentFolderId?: string) =>
    result<{ entityId: string }>(
      await account.request.post("/api/v1/file-library/folders", {
        data: {
          organizationId: account.organizationId,
          requestId: crypto.randomUUID(),
          name,
          parentFolderId,
        },
      }),
    );
  const project = await create("Website");
  const drafts = await create("Drafts", project.entityId);
  const assets = await create("Launch assets", drafts.entityId);
  await create("Launch budget");
  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/files", { folderId: project.entityId, view: "mine" });
  const results = page.getByRole("region", { name: "Files", exact: true });
  const inside = results.getByRole("link", { name: "Launch assets", exact: true });
  const outside = results.getByRole("link", { name: "Launch budget", exact: true });
  await page.getByLabel("Search files", { exact: true }).fill("Launch");
  await expect(inside).toBeVisible();
  await expect(outside).toHaveCount(0);
  await inside.click();
  await expect(page).toHaveURL(
    (url) =>
      url.searchParams.get("folderId") === assets.entityId &&
      url.searchParams.get("view") === "mine",
  );
  await page.goBack();
  await expect(inside).toBeVisible();
  await expect(outside).toHaveCount(0);
  await page.getByRole("button", { name: "My files", exact: true }).click();
  await expect(outside).toBeVisible();
});
