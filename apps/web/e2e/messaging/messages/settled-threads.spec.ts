import { conversation, post, test, visit, type Actor } from "../../test-support/fixtures";
import { captureScreenshot } from "../../test-support/screenshots";
import { expect } from "@playwright/test";

async function send(actor: Actor, conversationId: string, body: string, threadId?: string) {
  return (
    await post<{ id: string }>(actor, "messaging/messages", { conversationId, body, threadId })
  ).id;
}

async function settle(actor: Actor, messageId: string) {
  const response = await actor.request.post("/api/v1/messaging/messages/settle", {
    data: { organizationId: actor.organizationId, messageId, settled: true },
  });
  expect(response.ok(), "messaging/messages/settle fixture succeeds").toBe(true);
}

test("settled threads fold into runs that open on request, and settle or reopen from the message", async ({
  actors,
  client,
}) => {
  const { sender, member } = actors;
  const channel = await conversation(sender, [member.email]);
  await send(sender, channel.id, "Kickoff notes are in the doc");
  const launch = await send(
    sender,
    channel.id,
    "Can we move the launch to Thursday given the QA backlog?",
  );
  await send(member, channel.id, "QA needs two more days for the billing flows.", launch);
  await send(sender, channel.id, "Thursday it is. I'll tell support.", launch);
  await send(member, channel.id, "Deploy is green");
  const exportEndpoint = await send(
    sender,
    channel.id,
    "Should we drop the legacy export endpoint?",
  );
  await send(
    member,
    channel.id,
    "Three customers still call it weekly. Keep it for now.",
    exportEndpoint,
  );
  const onCall = await send(member, channel.id, "Who owns the on-call rotation in January?");
  await send(sender, channel.id, "I'll take the first two weeks.", onCall);
  await send(sender, channel.id, "Shipping it today");
  await send(member, channel.id, "Can someone review the pricing page copy?");
  await settle(member, launch);
  await settle(sender, exportEndpoint);
  await settle(member, onCall);

  const user = await client(sender);
  const { page } = user;
  await page.emulateMedia({ colorScheme: "light" });
  await visit(user, channel.id);
  const log = page.getByRole("log", { name: "Messages", exact: true });
  const single = log.getByRole("article", { name: "1 settled thread", exact: true });
  const showSingle = log.getByRole("button", { name: /^(Show|Hide) 1 settled thread$/ });
  const run = log.getByRole("button", { name: /^(Show|Hide) 2 settled threads$/ });
  const launchText = log.getByText("Can we move the launch to Thursday given the QA backlog?", {
    exact: true,
  });

  await test.step("a lone settled thread and a run of settled threads each fold to one row", async () => {
    await expect(single).toContainText(`Settled by ${member.name}`);
    await expect(single).toContainText("1 new");
    await expect(
      log.getByText(`Settled by ${sender.name} and ${member.name}`, { exact: true }),
    ).toBeVisible();
    await expect(launchText).toHaveCount(0);
    await expect(log.getByText("Should we drop the legacy export endpoint?")).toHaveCount(0);
    await expect(log.getByText("Deploy is green", { exact: true })).toBeVisible();
    await captureScreenshot(page, "settled-collapsed-light", { fullPage: false });
  });

  await test.step("opening a run shows its full messages", async () => {
    await showSingle.click();
    await run.click();
    await expect(launchText).toBeVisible();
    await expect(log.getByText("Should we drop the legacy export endpoint?")).toBeVisible();
    await expect(log.getByText("Who owns the on-call rotation in January?")).toBeVisible();
    await expect(log.getByRole("button", { name: "Reopen", exact: true })).toHaveCount(3);
    await captureScreenshot(page, "settled-expanded-light", { fullPage: false });
    await page.emulateMedia({ colorScheme: "dark" });
    await captureScreenshot(page, "settled-expanded-dark", { fullPage: false });
    await run.click();
    await showSingle.click();
    await expect(launchText).toHaveCount(0);
    await captureScreenshot(page, "settled-collapsed-dark", { fullPage: false });
    await page.emulateMedia({ colorScheme: "light" });
  });

  await test.step("settling from the message menu folds it", async () => {
    const pricing = log.getByRole("article").filter({ hasText: "pricing page copy" });
    await pricing.hover();
    await pricing.getByRole("button", { name: "More message actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Settle thread", exact: true }).click();
    await expect(single).toHaveCount(2);
    await expect(single.last()).toContainText(`Settled by ${sender.name}`);
    await expect(log.getByText("Can someone review the pricing page copy?")).toHaveCount(0);
  });

  await test.step("reopening from the open message unfolds it", async () => {
    await showSingle.first().click();
    await log.getByRole("button", { name: "Reopen", exact: true }).click();
    await expect(single).toHaveCount(1);
    await expect(launchText).toBeVisible();
  });
});
