import { conversation, conversationButton, test, visit } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("reference search never reuses the previous conversation's audience", async ({
  actors,
  client,
}) => {
  const [channel, second] = await Promise.all([
    conversation(actors.sender, [actors.member.email]),
    conversation(actors.sender),
  ]);
  const sender = await client(actors.sender);
  const { page } = sender;
  await visit(sender, channel.id);
  const editor = page.getByRole("textbox", { name: /^Message / });
  const picker = page.getByRole("region", { name: "Insert workspace reference" });
  const filterPeople = async () => {
    await picker.getByRole("button", { name: "Filter", exact: true }).click();
    await page.getByRole("option", { name: "Type", exact: true }).click();
    await page.getByRole("option", { name: /People.*@user:/ }).click();
  };
  const member = page.getByRole("option", { name: actors.member.name, exact: true });

  const memberQuery = actors.member.name.split(" ")[1];
  await editor.fill("@");
  await filterPeople();
  await editor.fill(`@${memberQuery}`);
  await expect(member).toBeVisible();
  await conversationButton(page, second.name).click();
  await expect(editor).toBeEmpty();
  await expect(member).toHaveCount(0);
  await editor.fill("@");
  await filterPeople();
  const searched = page.waitForResponse((response) => {
    if (new URL(response.url()).pathname !== "/api/v1/context/search") return false;
    const input = response.request().postDataJSON();
    return input.conversationId === second.id && input.query === memberQuery;
  });
  await editor.fill(`@${memberQuery}`);
  expect((await searched).ok()).toBe(true);
  await expect(page.getByText("No accessible references found.", { exact: true })).toBeVisible();
  await expect(member).toHaveCount(0);
});
