import { conversation, test, visit } from "../test-support/fixtures";
import { expect, type Locator } from "@playwright/test";

async function dropFiles(zone: Locator, name: string, contents: string) {
  const transfer = await zone.page().evaluateHandle(
    ({ name, contents }) => {
      const data = new DataTransfer();
      data.items.add(new File([contents], name, { type: "text/plain" }));
      return data;
    },
    { name, contents },
  );
  try {
    await zone.dispatchEvent("dragenter", { dataTransfer: transfer });
    await expect(zone.getByText("Drop files to attach", { exact: true })).toBeVisible();
    await zone.dispatchEvent("dragover", { dataTransfer: transfer });
    await zone.dispatchEvent("drop", { dataTransfer: transfer });
  } finally {
    await transfer.dispose();
  }
}

test("removed uploads stay out of sends and failed uploads retry without losing drafts", async ({
  actors,
  client,
}) => {
  test.setTimeout(60_000);
  const channel = await conversation(actors.sender);
  const sender = await client(actors.sender);
  const { page } = sender;

  await test.step("removing an active attachment aborts it and ignores its late completion", async () => {
    await visit(sender, channel.id);
    const zone = page.getByRole("region", { name: "Message attachments", exact: true });
    const completed = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const delivered = Promise.withResolvers<void>();
    const completionUrl = "**/api/v1/files/uploads/*/complete";
    await page.route(completionUrl, async (route) => {
      const response = await route.fetch();
      expect(response.ok()).toBe(true);
      expect((await response.json()).data.fileId).toBeTruthy();
      completed.resolve();
      await release.promise;
      try {
        await route.fulfill({ response });
      } finally {
        delivered.resolve();
      }
    });
    try {
      await dropFiles(zone, "removed.txt", "This real upload must not be sent.");
      await completed.promise;
      await expect(zone.getByText("Finishing upload", { exact: true })).toBeVisible();
      const aborted = page.waitForEvent("requestfailed", {
        predicate: (request) => new URL(request.url()).pathname.endsWith("/complete"),
      });
      await zone.getByRole("button", { name: "Remove removed.txt", exact: true }).click();
      expect((await aborted).failure()?.errorText).toContain("ERR_ABORTED");
      release.resolve();
      await delivered.promise;
      await expect(zone.getByRole("list", { name: "Selected attachments" })).toHaveCount(0);
      await expect(zone.getByRole("button", { name: "Send", exact: true })).toBeDisabled();

      const body = "Send only the text after removing the upload.";
      await zone.getByRole("textbox").fill(body);
      const sent = page.waitForRequest(
        (request) =>
          request.method() === "POST" &&
          new URL(request.url()).pathname === "/api/v1/messaging/messages",
      );
      await zone.getByRole("button", { name: "Send", exact: true }).click();
      expect((await sent).postDataJSON().attachmentFileIds).toEqual([]);
      const message = page.getByRole("article").filter({ hasText: body });
      await expect(message).toBeVisible();
      await expect(
        message.getByRole("link", { name: "Download removed.txt", exact: true }),
      ).toHaveCount(0);
      const response = await actors.sender.request.get("/api/v1/messaging/messages", {
        params: { organizationId: actors.sender.organizationId, conversationId: channel.id },
      });
      expect(response.ok()).toBe(true);
      const { data } = await response.json();
      expect(data.find((entry: { body: string }) => entry.body === body)).toMatchObject({
        attachments: [],
      });
    } finally {
      release.resolve();
      await page.unroute(completionUrl);
    }
  });

  await test.step("retrying a failed upload preserves the message draft", async () => {
    const zone = page.getByRole("region", { name: "Message attachments", exact: true });
    const input = zone.getByLabel("Choose attachment files");
    await zone.getByRole("textbox").fill("Keep this message while the upload retries.");
    await page.route("**/api/v1/files/uploads", (route) => route.abort(), { times: 1 });
    await input.setInputFiles({
      name: "retry.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("Retry content"),
    });
    await expect(zone.getByText("Upload failed. Try again.", { exact: true })).toBeVisible();
    await expect(zone.getByRole("button", { name: "Send", exact: true })).toBeDisabled();
    await zone.getByRole("button", { name: "Retry retry.txt", exact: true }).click();
    await expect(zone.getByText("Ready to attach", { exact: true })).toBeVisible();
    await expect(zone.getByRole("textbox")).toHaveText(
      "Keep this message while the upload retries.",
    );
    await zone.getByRole("button", { name: "Send", exact: true }).click();
    await expect(
      page
        .getByRole("article")
        .filter({ hasText: "Keep this message" })
        .getByRole("link", { name: "Download retry.txt" }),
    ).toBeVisible();
  });
});
