import { conversation, expectChange, post, test, visit } from "../test-support/fixtures";
import { numbered, postAll } from "./seed-messages";
import { expect, type Locator } from "@playwright/test";

const phase = process.env.LAYOUT_SHIFT_AUDIT_PHASE ?? "after";

async function geometry(button: Locator) {
  return button.evaluate((node) => {
    const bounds = node.getBoundingClientRect();
    const style = getComputedStyle(node);
    return {
      text: node.textContent,
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      fontFamily: style.fontFamily,
      fontSize: style.fontSize,
      fontWeight: style.fontWeight,
      fontVariantNumeric: style.fontVariantNumeric,
    };
  });
}

test("two-digit reply counts keep their width across a real live update at 390px and 1440px", async ({
  actors,
  client,
}, testInfo) => {
  test.setTimeout(60_000);
  expect(["before", "after"], "Use a supported audit phase").toContain(phase);
  const owner = actors.sender;
  const channel = await conversation(owner);
  const viewports = [
    { width: 390, height: 844 },
    { width: 1440, height: 900 },
  ] as const;
  // Each viewport gets its own root with 11 replies, so each sees 11 become 12.
  const roots = await Promise.all(
    viewports.map(async (viewport) => {
      const body = `Compare the width of eleven and twelve replies at ${viewport.width}px.`;
      const root = await post<{ id: string }>(owner, "messaging/messages", {
        conversationId: channel.id,
        body,
      });
      const replies = { conversationId: channel.id, threadId: root.id };
      await postAll(owner, replies, numbered("Counter fixture reply", 1, 12));
      return { viewport, body, replies };
    }),
  );
  const viewer = await client(owner);
  const { page } = viewer;
  const count = 11;
  for (const { viewport, body, replies } of roots) {
    await test.step(`message counter layout at ${viewport.width}px`, async () => {
      await page.setViewportSize(viewport);
      await visit(viewer, channel.id);
      const row = page
        .getByRole("log", { name: "Messages", exact: true })
        .getByRole("article")
        .filter({ hasText: body });
      const current = row.getByRole("button", { name: `${count} replies`, exact: true });
      await expect(current).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      const before = await geometry(current);
      const since = viewer.events.length;
      await post(owner, "messaging/messages", {
        ...replies,
        body: `Counter fixture reply ${count + 1}`,
      });
      await expectChange(viewer, since, "messaging", channel.id);
      const next = row.getByRole("button", { name: `${count + 1} replies`, exact: true });
      await expect(next).toBeVisible();
      await expect(current).toHaveCount(0);
      const after = await geometry(next);
      await testInfo.attach(`reply-counter-geometry-${viewport.width}`, {
        contentType: "application/json",
        body: JSON.stringify(
          { phase, viewport, before, after, widthDrift: after.width - before.width },
          null,
          2,
        ),
      });
      if (phase !== "before")
        expect(
          Math.abs(after.width - before.width),
          `Changing ${count} to ${count + 1} does not change the width of the reply button`,
        ).toBeLessThanOrEqual(1);
    });
  }
});
