import { conversation, test } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("a remote archive removes write controls without losing the member's draft on restore", async ({
  actors,
  client,
}) => {
  const channel = await conversation(actors.sender, [actors.member.email]);
  const { page } = await client(actors.member);
  await page.goto(
    `/messages?workspaceId=${actors.member.organizationId}&conversationId=${channel.id}`,
  );
  const composer = page.getByRole("textbox", { name: /^Message / });
  await composer.fill("Keep my unsent draft");
  const setArchived = async (archived: boolean) => {
    const response = await actors.sender.request.post("/api/v1/messaging/conversations/archive", {
      data: { organizationId: actors.sender.organizationId, conversationId: channel.id, archived },
    });
    expect(response.ok()).toBe(true);
  };
  await setArchived(true);
  await expect(composer).toHaveCount(0);
  await expect(
    page.getByText("Archived. Existing calls and agent work can finish. New activity is disabled."),
  ).toBeVisible();
  await setArchived(false);
  await expect(composer).toBeVisible();
  await expect(composer).toHaveText("Keep my unsent draft");
});
