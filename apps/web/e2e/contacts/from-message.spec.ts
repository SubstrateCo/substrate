import { result } from "../../../server/integration/test-support/api";
import { readContactRecord } from "../../../server/integration/test-support/contacts";
import { conversation, post, visit } from "../test-support/fixtures";
import { test } from "../test-support/workspace-fixtures";
import { expect } from "@playwright/test";

test("a retry after a lost creation response keeps the same request ID and one record", async ({
  account,
  client,
}) => {
  const channel = await conversation(account);
  const body = "Private source observation";
  await post(account, "messaging/messages", { conversationId: channel.id, body });
  const user = await client(account);
  const { page } = user;
  await visit(user, channel.id);
  const source = page.getByRole("article").filter({ hasText: body });
  await source.getByRole("button", { name: "More message actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Link records", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "Link existing records", exact: true });
  await picker.getByRole("combobox", { name: "Records", exact: true }).click();
  await picker
    .getByRole("button", { name: "Create company from this message", exact: true })
    .click();
  const editor = page.getByRole("dialog", { name: "New company", exact: true });
  await editor.getByLabel("Name", { exact: true }).fill("Retry-safe source business");
  await editor.getByRole("button", { name: "Create company", exact: true }).click();
  const confirmation = page.getByRole("dialog", {
    name: "Create company from this message?",
    exact: true,
  });
  const requests: { requestId: string }[] = [];
  await page.route("**/api/v1/contacts/from-message", async (route) => {
    requests.push(route.request().postDataJSON());
    if (requests.length === 1) {
      const committed = await route.fetch();
      expect(committed.ok()).toBe(true);
      await route.abort("failed");
    } else await route.continue();
  });
  const save = confirmation.getByRole("button", {
    name: "Create company and save source",
    exact: true,
  });
  await save.click();
  const error = confirmation.getByRole("alert");
  await expect(error).toBeVisible();
  await expect(error).toHaveText(
    /^Couldn['’]t reach the server\. Check your connection and try again\.$/,
  );
  await save.click();
  await expect(confirmation).toHaveCount(0);
  expect(requests).toHaveLength(2);
  expect(requests[1]!.requestId).toBe(requests[0]!.requestId);
  const records = await result<{ entityId: string }[]>(
    await readContactRecord(account, "companies", { search: "Retry-safe source business" }),
  );
  expect(records).toHaveLength(1);
});
