import type { PresencePreferences } from "@substrate/contracts/presence";

import { provisionWorkspaceSession } from "../../../../server/integration/test-support/organizations";
import { conversation, test, visit, type Actor, type Client } from "../../test-support/fixtures";
import { captureScreenshot } from "../../test-support/screenshots";
import { parallelSteps } from "../viewports";
import { expect, type Locator, type Page } from "@playwright/test";

async function save(actor: Actor, change: Partial<PresencePreferences>) {
  const response = await actor.request.patch("/api/v1/presence/preferences", {
    data: { organizationId: actor.organizationId, ...change },
  });
  expect(response.ok(), "Presence preferences fixture saves").toBe(true);
}

async function openProfile(page: Page, actor: Actor) {
  const viewport = page.viewportSize();
  if (viewport && viewport.width < 768) {
    await page.getByRole("button", { name: "All apps", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Apps", exact: true })).toBeVisible();
  }
  await page.getByRole("button", { name: `Signed in as ${actor.name}`, exact: true }).click();
  const menu = page.getByRole("dialog", { name: "User actions", exact: true });
  await expect(menu.getByRole("combobox", { name: "Availability", exact: true })).toBeVisible();
  return menu;
}

async function openPrivacy(user: Client) {
  await visit(user, undefined, "/settings/user");
  const presence = user.page.getByRole("region", { name: "Presence", exact: true });
  await expect(presence.getByRole("switch", { name: "Share presence", exact: true })).toBeVisible();
  return presence;
}

test("availability syncs across workspaces while each workspace keeps its own visibility", async ({
  account,
  client,
  freshSession,
}) => {
  const organizationName = `Second workspace ${crypto.randomUUID()}`;
  const organization = await provisionWorkspaceSession(
    account.request,
    organizationName,
    `presence-${crypto.randomUUID()}`,
  );
  const otherAccount = await freshSession({
    ...account,
    organizationId: organization.id,
    organizationName,
  });
  const firstAccount = await freshSession(account);
  const first = await client(firstAccount);
  const second = await client(otherAccount);
  await visit(first);
  const secondPrivacy = await openPrivacy(second);
  await secondPrivacy.getByRole("switch", { name: "Share presence", exact: true }).click();
  await expect(
    secondPrivacy.getByRole("switch", { name: "Share presence", exact: true }),
  ).not.toBeChecked();
  let secondProfile = await openProfile(second.page, otherAccount);
  let firstProfile = await openProfile(first.page, firstAccount);
  await firstProfile.getByRole("combobox", { name: "Availability", exact: true }).click();
  await first.page.getByRole("option", { name: "Away until cleared", exact: true }).click();
  await expect(
    secondProfile.getByRole("combobox", { name: "Availability", exact: true }),
  ).toHaveText("Away until cleared");
  await second.page.keyboard.press("Escape");
  await expect(
    secondPrivacy.getByRole("switch", { name: "Share presence", exact: true }),
  ).not.toBeChecked();
  const firstPrivacy = await openPrivacy(first);
  await expect(
    firstPrivacy.getByRole("switch", { name: "Share presence", exact: true }),
  ).toBeChecked();
  firstProfile = await openProfile(first.page, firstAccount);
  secondProfile = await openProfile(second.page, otherAccount);
  await secondProfile.getByRole("combobox", { name: "Availability", exact: true }).click();
  await second.page.getByRole("option", { name: "Based on activity", exact: true }).click();
  await expect(
    firstProfile.getByRole("combobox", { name: "Availability", exact: true }),
  ).toHaveText("Based on activity");
});

const viewports = [
  { name: "desktop", width: 1280, height: 900 },
  { name: "mobile-web", width: 390, height: 844 },
];

// One partner changes availability; a desktop viewer and a phone viewer check the member list
// side by side. The partner's own controls use the default desktop page.
test("authorized partner availability updates in the member list on desktop and mobile-web", async ({
  actors,
  partnerAccount,
  client,
}) => {
  const reset = {
    mode: "automatic",
    expiresAt: null,
    sharing: true,
    partnerSharing: true,
  } as const;
  try {
    await save(partnerAccount, { ...reset, mode: "away" });
    const channel = await conversation(
      actors.sender,
      [actors.member.email, partnerAccount.email],
      [partnerAccount],
    );
    const partner = await client(partnerAccount);
    await visit(partner, channel.id);
    const rows = new Map<string, Locator>();
    await parallelSteps(
      viewports.map((viewport) => [
        `authorized partner availability shows in the member list on ${viewport.name}`,
        async () => {
          const viewer = await client(actors.sender);
          await viewer.page.setViewportSize(viewport);
          await visit(viewer, channel.id);
          // A phone header keeps the members in its More menu.
          if (viewport.name === "mobile-web") {
            await viewer.page
              .getByRole("button", { name: "Conversation actions", exact: true })
              .click();
            await viewer.page.getByRole("menuitem", { name: "Members 3", exact: true }).click();
          } else
            await viewer.page
              .getByRole("button", { name: "Members, 3 members", exact: true })
              .click();
          const members = viewer.page.getByRole("dialog", { name: "Members", exact: true });
          const row = members.getByRole("listitem").filter({ hasText: partnerAccount.name });
          rows.set(viewport.name, row);
          const badge = row.getByRole("img", { name: "Away", exact: true });
          await expect(badge).toBeVisible();
          const face = await row.locator('[data-slot="avatar"]').boundingBox();
          const indicator = await badge.boundingBox();
          if (!face || !indicator) throw new Error("Partner avatar and presence must be visible");
          expect(indicator.width).toBe(10);
          const centerX = indicator.x + indicator.width / 2 - face.x;
          const centerY = indicator.y + indicator.height / 2 - face.y;
          expect(centerX).toBe(Math.round(face.width * 0.85));
          expect(centerY).toBe(Math.round(face.height * 0.85));
          await captureScreenshot(viewer.page, `presence-partner-members-${viewport.name}`);
        },
      ]),
    );
    const privacy = await openPrivacy(partner);
    await privacy.getByRole("switch", { name: "With channel partners", exact: true }).click();
    await expect(
      privacy.getByRole("switch", { name: "With channel partners", exact: true }),
    ).not.toBeChecked();
    await parallelSteps(
      viewports.map((viewport) => [
        `withdrawn partner sharing shows the partner offline on ${viewport.name}`,
        async () => {
          const row = rows.get(viewport.name)!;
          await expect(row.getByRole("img", { name: "Offline", exact: true })).toBeVisible();
          await expect(row.getByRole("img", { name: "Away", exact: true })).toHaveCount(0);
        },
      ]),
    );
    const profile = await openProfile(partner.page, partnerAccount);
    await profile.getByRole("combobox", { name: "Availability", exact: true }).click();
    await partner.page.getByRole("option", { name: "Appear offline", exact: true }).click();
    await expect(profile.getByRole("img", { name: "Offline", exact: true })).toBeVisible();
  } finally {
    await save(partnerAccount, reset);
  }
});
