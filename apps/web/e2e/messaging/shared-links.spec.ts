import { conversation, isolateContext, post, send, test, visit } from "../test-support/fixtures";
import { captureScreenshot } from "../test-support/screenshots";
import { project } from "../test-support/tasks";
import { expect, type Page } from "@playwright/test";

/** Keeps URL-derived link names: a title fetched from the public site would replace them. */
async function withoutFetchedTitles(page: Page) {
  isolateContext(page);
  await page.route("**/api/v1/links/metadata", (route) =>
    route.fulfill({ json: { success: true, data: { title: null } } }),
  );
}

test("shared links use local product marks and follow the selected app theme", async ({
  account,
  client,
}) => {
  const channel = await conversation(account);
  const products = [
    ["https://github.com/acme/work", "github"],
    ["https://x.com/acme/status/1", "x"],
    ["https://www.reddit.com/r/acme", "reddit"],
    ["https://docs.google.com/document/d/abc", "google-docs"],
    ["https://docs.google.com/spreadsheets/d/abc", "google-sheets"],
    ["https://docs.google.com/presentation/d/abc", "google-slides"],
    ["https://drive.google.com/file/d/abc", "google-drive"],
    ["https://youtu.be/abc", "youtube"],
    ["https://meet.google.com/abc-defg-hij", "google-meet"],
    ["https://zoom.us/j/123", "zoom"],
    ["https://teams.microsoft.com/l/meetup-join/abc", "microsoft-teams"],
  ] as const;
  await post(account, "messaging/messages", {
    conversationId: channel.id,
    body: [...products.map(([href]) => href), "https://example.com/unknown"].join("\n"),
  });
  const user = await client(account);
  const { page } = user;
  await page.emulateMedia({ colorScheme: "light" });
  await visit(user, channel.id);
  let darkGithub: string | null = null;
  for (const theme of ["dark", "light"] as const) {
    await page.getByRole("button", { name: `Signed in as ${account.name}`, exact: true }).click();
    await page.getByLabel(theme === "dark" ? "Dark" : "Light", { exact: true }).click();
    await page.keyboard.press("Escape");
    await expect(page.locator("html")).toHaveClass(theme === "dark" ? /dark/ : /light/);
    await page.getByRole("button", { name: "Shared links", exact: true }).click();
    const sheet = page.getByRole("dialog", { name: "Shared links", exact: true });
    for (const [href, product] of products) {
      const row = sheet.locator('[data-slot="item"]').filter({
        has: page.locator(`a[href="${href}"]`),
      });
      const icon = row.locator("img:visible");
      await expect(icon).toHaveCount(1);
      const filename = product === "github" || product === "x" ? `${product}-${theme}` : product;
      await expect(icon).toHaveAttribute(
        "src",
        new RegExp(`${filename}[^/]*\\.svg|^data:image/svg\\+xml`),
      );
      await expect(icon).toHaveJSProperty("complete", true);
      await expect(icon).not.toHaveJSProperty("naturalWidth", 0);
      const source = await icon.getAttribute("src");
      if (product === "github") {
        if (theme === "dark") darkGithub = source;
        else expect(source).not.toBe(darkGithub);
      }
      if (!source?.startsWith("data:image/svg+xml"))
        expect(new URL(source!, page.url()).origin).toBe(new URL(page.url()).origin);
    }
    const unknown = sheet.locator('[data-slot="item"]').filter({
      has: page.locator('a[href="https://example.com/unknown"]'),
    });
    await expect(unknown.locator("img")).toHaveCount(0);
    await expect(unknown.locator("svg").first()).toBeVisible();
    await captureScreenshot(page, `brand-links-${theme}`);
    await page.keyboard.press("Escape");
  }
});

test("a conversation without links shows one centered empty state and no pager", async ({
  account,
  client,
}) => {
  const channel = await conversation(account);
  await post(account, "messaging/messages", { conversationId: channel.id, body: "No links here" });
  const user = await client(account);
  const { page } = user;
  await visit(user, channel.id);
  await page.getByRole("button", { name: "Shared links", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Shared links", exact: true });
  await expect(sheet.getByRole("heading", { name: "No shared links yet" })).toBeVisible();
  await expect(sheet.getByRole("navigation")).toHaveCount(0);
  await captureScreenshot(page, "shared-links-empty");
});

test("recognized previews can be hidden, and shared links jump to their source", async ({
  actors,
  client,
}) => {
  const channel = await conversation(actors.sender);
  const sender = await client(actors.sender);
  const { page } = sender;
  await withoutFetchedTitles(page);
  await visit(sender, channel.id);
  await send(page, "https://github.com/acme/work/pull/42?tab=files");
  const message = page.getByRole("article").filter({
    has: page.locator('a[href="https://github.com/acme/work/pull/42?tab=files"]'),
  });
  await expect(message.getByRole("link", { name: "acme/work · Pull request #42" })).toHaveAttribute(
    "href",
    "https://github.com/acme/work/pull/42?tab=files",
  );
  await expect(message.getByText("GitHub · github.com", { exact: true })).toBeVisible();
  await message.getByRole("button", { name: "Hide preview" }).click();
  await expect(
    message.getByRole("link", {
      name: "https://github.com/acme/work/pull/42?tab=files",
      exact: true,
    }),
  ).toBeVisible();
  await message.getByRole("button", { name: "Reply in thread", exact: true }).click();
  await send(page, "Review https://www.reddit.com/r/acme/comments/abc/launch", "Reply in thread");
  await page.getByRole("button", { name: "Shared links", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Shared links", exact: true });
  await expect(sheet.getByRole("link", { name: "Reddit", exact: true })).toBeVisible();
  await expect(sheet.getByRole("link", { name: "acme/work · Pull request #42" })).toBeVisible();
  await sheet.getByRole("button", { name: "Jump to reply", exact: true }).click();
  await expect(sheet).not.toBeVisible();
  const thread = page.getByRole("complementary", { name: "Thread", exact: true });
  await expect(
    thread.getByRole("link", {
      name: "https://www.reddit.com/r/acme/comments/abc/launch",
      exact: true,
    }),
  ).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Shared links", exact: true }).click();
  await expect(
    page
      .getByRole("dialog", { name: "Shared links" })
      .getByRole("link", { name: "Reddit", exact: true }),
  ).toBeVisible();
});

test("a task's shared links preserve discussion context and open the exact source", async ({
  account,
  client,
}) => {
  const work = await project(account);
  const task = await post<{ id: string }>(account, "tasks/mutations", {
    action: "createTask",
    organizationId: account.organizationId,
    projectEntityId: work.entityId,
    title: "Review shared design",
    description: "https://github.com/acme/work/issues/7",
  });
  const discussion = await post<{ conversationId: string }>(account, "context/discussion", {
    organizationId: account.organizationId,
    entityId: task.id,
  });
  const source = await post<{ id: string }>(account, "messaging/messages", {
    conversationId: discussion.conversationId,
    body: "https://www.reddit.com/r/acme/comments/abc/task",
  });
  const user = await client(account);
  const { page } = user;
  await withoutFetchedTitles(page);
  await visit(user, undefined, "/tasks", { projectId: work.entityId, taskId: task.id });
  const detail = page.getByRole("region", { name: "Task details", exact: true });
  await expect(
    detail.getByRole("link", { name: "acme/work · Issue #7", exact: true }),
  ).toBeVisible();
  await detail.getByRole("button", { name: "Shared links", exact: true }).click();
  const links = page.getByRole("dialog", { name: "Shared links", exact: true });
  await expect(links.getByRole("link", { name: "Reddit", exact: true })).toBeVisible();
  await links.getByRole("button", { name: "Jump to message", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`messageId=${source.id}`));
  await expect(
    page
      .getByRole("complementary", { name: "Thread", exact: true })
      .getByRole("article")
      .filter({ hasText: "Reddit · www.reddit.com" }),
  ).toBeVisible();
});

test("public titles shorten raw links while custom labels and private fallbacks stay intact", async ({
  account,
  client,
}) => {
  const channel = await conversation(account);
  const repository = "https://github.com/oven-sh/bun";
  const specification = "https://www.rfc-editor.org/rfc/rfc9110";
  const privateFile = "https://drive.google.com/file/d/private/view?usp=sharing#details";
  await post(account, "messaging/messages", {
    conversationId: channel.id,
    body: `${repository}\n\nSpec: ${specification}\n\n[Read the spec](${specification})\n\n${privateFile}`,
  });
  const user = await client(account);
  const { page } = user;
  isolateContext(page);
  const titles = new Map([
    [repository, "Bun — JavaScript runtime"],
    [specification, "RFC 9110: HTTP Semantics"],
  ]);
  await page.route("**/api/v1/links/metadata", (route) =>
    route.fulfill({
      json: {
        success: true,
        data: { title: titles.get(route.request().postDataJSON().href) ?? null },
      },
    }),
  );
  await visit(user, channel.id);
  for (const mode of ["dark", "light"] as const) {
    await page.getByRole("button", { name: `Signed in as ${account.name}`, exact: true }).click();
    await page.getByLabel(mode === "dark" ? "Dark" : "Light", { exact: true }).click();
    await page.keyboard.press("Escape");
    const message = page
      .getByRole("article")
      .filter({ has: page.locator(`a[href="${repository}"]`) });
    await expect(
      message.getByRole("link", { name: "Bun — JavaScript runtime", exact: true }),
    ).toHaveAttribute("href", repository);
    await expect(
      message.getByRole("link", { name: "RFC 9110: HTTP Semantics", exact: true }),
    ).toHaveAttribute("href", specification);
    await expect(message.getByRole("link", { name: "Read the spec", exact: true })).toHaveAttribute(
      "href",
      specification,
    );
    await expect(message.getByRole("link", { name: "File", exact: true })).toHaveAttribute(
      "href",
      privateFile,
    );
    await captureScreenshot(page, `public-link-titles-${mode}`);
    await page.getByRole("button", { name: "Shared links", exact: true }).click();
    const sheet = page.getByRole("dialog", { name: "Shared links", exact: true });
    await expect(
      sheet.getByRole("link", { name: "Bun — JavaScript runtime", exact: true }),
    ).toBeVisible();
    await expect(
      sheet.getByRole("link", { name: "RFC 9110: HTTP Semantics", exact: true }),
    ).toBeVisible();
    await expect(sheet.getByRole("link", { name: "File", exact: true })).toHaveAttribute(
      "href",
      privateFile,
    );
    await captureScreenshot(page, `public-link-titles-shared-${mode}`);
    await page.keyboard.press("Escape");
  }
});
