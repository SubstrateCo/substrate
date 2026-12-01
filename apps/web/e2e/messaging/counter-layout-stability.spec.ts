import { conversation, expectChange, post, test, visit } from "../test-support/fixtures";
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

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
]) {
  test.describe(`message counter layout at ${viewport.width}px`, () => {
    test.use({ viewport });

    test("two-digit reply counts keep their width across a real live update", async ({
      actors,
      client,
    }, testInfo) => {
      test.setTimeout(60_000);
      expect(["before", "after"], "Use a supported audit phase").toContain(phase);
      const owner = actors.sender;
      const channel = await conversation(owner);
      const body = "Compare the width of eleven and twelve replies.";
      const root = await post<{ id: string }>(owner, "messaging/messages", {
        conversationId: channel.id,
        body,
      });
      for (let index = 1; index <= 11; index++)
        await post(owner, "messaging/messages", {
          conversationId: channel.id,
          threadId: root.id,
          body: `Counter fixture reply ${index}`,
        });
      const viewer = await client(owner);
      const { page } = viewer;
      await visit(viewer, channel.id);
      const row = page
        .getByRole("log", { name: "Messages", exact: true })
        .getByRole("article")
        .filter({ hasText: body });
      const eleven = row.getByRole("button", { name: "11 replies", exact: true });
      await expect(eleven).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      // Readiness is asserted above. Preserve readable before/after windows in the audit video.
      await page.waitForTimeout(700);
      const before = await geometry(eleven);
      const since = viewer.events.length;
      await post(owner, "messaging/messages", {
        conversationId: channel.id,
        threadId: root.id,
        body: "Counter fixture reply 12",
      });
      await expectChange(viewer, since, "messaging", channel.id);
      const twelve = row.getByRole("button", { name: "12 replies", exact: true });
      await expect(twelve).toBeVisible();
      await expect(eleven).toHaveCount(0);
      await page.waitForTimeout(700);
      const after = await geometry(twelve);
      await testInfo.attach("reply-counter-geometry", {
        contentType: "application/json",
        body: JSON.stringify(
          {
            phase,
            viewport,
            before,
            after,
            widthDrift: after.width - before.width,
          },
          null,
          2,
        ),
      });
      if (phase !== "before")
        expect(
          Math.abs(after.width - before.width),
          "Changing 11 to 12 does not change the width of the reply button",
        ).toBeLessThanOrEqual(1);
    });
  });
}
