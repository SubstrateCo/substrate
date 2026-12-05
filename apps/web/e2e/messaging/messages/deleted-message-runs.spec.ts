import { conversation, post, test, visit, type Actor } from "../../test-support/fixtures";
import { captureScreenshot } from "../../test-support/screenshots";
import { expect } from "@playwright/test";

async function remove(actor: Actor, messageId: string) {
  const response = await actor.request.post("/api/v1/messaging/messages/delete", {
    data: { organizationId: actor.organizationId, messageId },
  });
  expect(response.ok(), "messaging/messages/delete fixture succeeds").toBe(true);
}

async function postInOrder(actor: Actor, conversationId: string, bodies: string[]) {
  const ids: string[] = [];
  for (const body of bodies)
    ids.push(
      (await post<{ id: string }>(actor, "messaging/messages", { conversationId, body })).id,
    );
  return ids;
}

test("adjacent deleted messages collapse into one run that opens and closes", async ({
  actors,
  client,
}) => {
  const channel = await conversation(actors.sender, [actors.member.email]);
  await postInOrder(actors.sender, channel.id, ["Kickoff notes are in the doc"]);
  const senderDeleted = await postInOrder(actors.sender, channel.id, [
    "Draft one",
    "Draft two",
    "Draft three",
  ]);
  const memberDeleted = await postInOrder(actors.member, channel.id, ["Wrong channel", "Oops"]);
  await postInOrder(actors.member, channel.id, ["Looks good to me"]);
  const alone = await postInOrder(actors.sender, channel.id, ["Typo"]);
  await postInOrder(actors.sender, channel.id, ["Shipping it today"]);
  await Promise.all(
    [
      ...senderDeleted.map((id) => remove(actors.sender, id)),
      ...memberDeleted.map((id) => remove(actors.member, id)),
    ].concat(remove(actors.sender, alone[0]!)),
  );

  const sender = await client(actors.sender);
  const { page } = sender;
  await page.emulateMedia({ colorScheme: "light" });
  await visit(sender, channel.id);
  const log = page.getByRole("log", { name: "Messages", exact: true });
  const run = log.getByRole("button", { name: /^(Show|Hide) 5 deleted messages$/ });

  await test.step("a run of deleted messages shows one summary row", async () => {
    await expect(run).toHaveAttribute("aria-expanded", "false");
    await expect(
      log.getByText(`Deleted by ${actors.sender.name} and ${actors.member.name}`, { exact: true }),
    ).toBeVisible();
    await expect(log.getByText("Kickoff notes are in the doc", { exact: true })).toBeVisible();
    await expect(log.getByText("Looks good to me", { exact: true })).toBeVisible();
    // Only the lone deletion keeps its own placeholder.
    await expect(log.getByText("Message deleted", { exact: true })).toHaveCount(1);
    await captureScreenshot(page, "deleted-run-collapsed-light", { fullPage: false });
  });

  await test.step("opening the run shows each deleted message", async () => {
    await run.click();
    await expect(run).toHaveAttribute("aria-expanded", "true");
    await expect(log.getByText("Message deleted", { exact: true })).toHaveCount(6);
    await captureScreenshot(page, "deleted-run-expanded-light", { fullPage: false });
  });

  await test.step("closing the run hides them again", async () => {
    await run.click();
    await expect(run).toHaveAttribute("aria-expanded", "false");
    await expect(log.getByText("Message deleted", { exact: true })).toHaveCount(1);
  });

  await page.emulateMedia({ colorScheme: "dark" });
  await captureScreenshot(page, "deleted-run-collapsed-dark", { fullPage: false });
  await run.click();
  await expect(log.getByText("Message deleted", { exact: true })).toHaveCount(6);
  await captureScreenshot(page, "deleted-run-expanded-dark", { fullPage: false });
});
