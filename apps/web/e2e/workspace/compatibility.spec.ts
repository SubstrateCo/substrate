import { compatibilityPath, apiProtocol } from "@substrate/contracts/compatibility";

import { conversation, isolateContext, test, visit } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("a runtime compatibility block preserves an unsent draft until explicit recovery", async ({
  actors,
  client,
}) => {
  const channel = await conversation(actors.sender);
  const sender = await client(actors.sender);
  const { page } = sender;
  isolateContext(page);
  await visit(sender, channel.id);
  const editor = page.getByRole("textbox", { name: /^Message / });
  await editor.fill("Keep this unsent draft through the update gate");
  const draft = await editor.elementHandle();
  let protocol = apiProtocol + 1;
  await page.route(`**${compatibilityPath}`, (route) =>
    route.fulfill({ json: { supportedProtocols: [protocol] } }),
  );
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(
    page.getByRole("heading", { name: "Update Substrate to continue", exact: true }),
  ).toBeVisible();
  expect(await draft!.evaluate((element) => element.closest("[inert]") !== null)).toBe(true);
  protocol = apiProtocol;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  // An ambient successful check must not release the latch.
  await expect(page.getByRole("button", { name: "Check again", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Check again", exact: true }).click();
  await expect(editor).toHaveText("Keep this unsent draft through the update gate");
  expect(await editor.evaluate((element) => element.closest("[inert]") === null)).toBe(true);
});
