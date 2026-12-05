import type { PresencePreferences } from "@substrate/contracts/presence";

import { provisionWorkspaceSession } from "../../../../server/integration/test-support/organizations";
import { conversation, test, visit, type Actor, type Client } from "../../test-support/fixtures";
import { captureScreenshot, capturingScreenshots } from "../../test-support/screenshots";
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
  await second.page.getByRole("option", { name: "Automatic", exact: true }).click();
  await expect(
    firstProfile.getByRole("combobox", { name: "Availability", exact: true }),
  ).toHaveText("Automatic");
});

const viewports = [
  { name: "desktop", width: 1280, height: 900 },
  { name: "mobile-web", width: 390, height: 844 },
];

for (const viewport of viewports) {
  test(`availability and workspace privacy persist on ${viewport.name}`, async ({
    account,
    client,
  }) => {
    const user = await client(account);
    await user.page.setViewportSize(viewport);
    await visit(user);
    let menu = await openProfile(user.page, account);
    const availability = () => menu.getByRole("combobox", { name: "Availability", exact: true });
    await availability().focus();
    await user.page.keyboard.press("ArrowDown");
    await expect(user.page.getByRole("option", { name: "Automatic", exact: true })).toBeFocused();
    await user.page.keyboard.press("ArrowDown");
    await expect(
      user.page.getByRole("option", { name: "Away for 1 hour", exact: true }),
    ).toBeFocused();
    await user.page.keyboard.press("Enter");
    await expect(availability()).toHaveText("Away for 1 hour");
    await expect(menu.getByRole("img", { name: "Away", exact: true })).toBeVisible();
    await expect(
      user.page
        .getByRole("button", { name: `Signed in as ${account.name}`, exact: true })
        .getByRole("img", { name: "Away", exact: true }),
    ).toHaveCSS("width", viewport.name === "mobile-web" ? "8px" : "10px");
    await expect(menu.getByRole("switch")).toHaveCount(0);
    await captureScreenshot(user.page, `presence-profile-${viewport.name}`);
    await availability().click();
    await user.page.getByRole("option", { name: "Appear offline", exact: true }).click();
    await expect(menu.getByRole("img", { name: "Offline", exact: true })).toBeVisible();

    let privacy = await openPrivacy(user);
    await privacy.getByRole("switch", { name: "With channel partners", exact: true }).click();
    await expect(
      privacy.getByRole("switch", { name: "With channel partners", exact: true }),
    ).not.toBeChecked();
    await privacy.getByRole("switch", { name: "Share presence", exact: true }).click();
    await expect(
      privacy.getByRole("switch", { name: "Share presence", exact: true }),
    ).not.toBeChecked();
    if (capturingScreenshots) {
      await privacy.scrollIntoViewIfNeeded();
      await captureScreenshot(user.page, `presence-privacy-settings-${viewport.name}`);
    }
    privacy = await openPrivacy(user);
    await expect(
      privacy.getByRole("switch", { name: "Share presence", exact: true }),
    ).not.toBeChecked();
    await expect(
      privacy.getByRole("switch", { name: "With channel partners", exact: true }),
    ).not.toBeChecked();
    await privacy.getByRole("switch", { name: "Share presence", exact: true }).click();
    await expect(
      privacy.getByRole("switch", { name: "Share presence", exact: true }),
    ).toBeChecked();
    await expect(
      privacy.getByRole("switch", { name: "With channel partners", exact: true }),
    ).toBeEnabled();
    await privacy.getByRole("switch", { name: "With channel partners", exact: true }).click();
    const confirm = user.page.getByRole("dialog", {
      name: "Share presence with channel partners?",
      exact: true,
    });
    await confirm.getByRole("button", { name: "Share presence", exact: true }).click();
    await expect(confirm).toHaveCount(0);
    await expect(
      privacy.getByRole("switch", { name: "With channel partners", exact: true }),
    ).toBeChecked();
    await visit(user);
    menu = await openProfile(user.page, account);
    await expect(availability()).toHaveText("Appear offline");
    await availability().click();
    await user.page.getByRole("option", { name: "Automatic", exact: true }).click();
    await expect(availability()).toHaveText("Automatic");
  });
}

// One partner changes availability; a desktop viewer and a phone viewer check the member list
// side by side. The partner's own controls use the default desktop page.
test("authorized partner availability updates in the member list on desktop and mobile-web", async ({
  actors,
  client,
}) => {
  const reset = {
    mode: "automatic",
    expiresAt: null,
    sharing: true,
    partnerSharing: true,
  } as const;
  try {
    await save(actors.partner, { ...reset, mode: "away" });
    const channel = await conversation(
      actors.sender,
      [actors.member.email, actors.partner.email],
      [actors.partner],
    );
    const partner = await client(actors.partner);
    await visit(partner, channel.id);
    const rows = new Map<string, Locator>();
    await parallelSteps(
      viewports.map((viewport) => [
        `authorized partner availability shows in the member list on ${viewport.name}`,
        async () => {
          const viewer = await client(actors.sender);
          await viewer.page.setViewportSize(viewport);
          await visit(viewer, channel.id);
          await viewer.page
            .getByRole("button", { name: "Members, 3 members", exact: true })
            .click();
          const members = viewer.page.getByRole("dialog", { name: "Members", exact: true });
          const row = members.getByRole("listitem").filter({ hasText: actors.partner.name });
          rows.set(viewport.name, row);
          const badge = row.getByRole("img", { name: "Away", exact: true });
          await expect(badge).toBeVisible();
          const face = await row.locator('[data-slot="avatar"]').boundingBox();
          const indicator = await badge.boundingBox();
          if (!face || !indicator) throw new Error("Partner avatar and presence must be visible");
          expect(indicator.width).toBe(viewport.name === "mobile-web" ? 10 : 12);
          expect(indicator.x).toBeGreaterThanOrEqual(face.x);
          expect(indicator.x + indicator.width).toBeLessThanOrEqual(face.x + face.width);
          expect(indicator.y + indicator.height).toBeLessThanOrEqual(face.y + face.height);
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
    const profile = await openProfile(partner.page, actors.partner);
    await profile.getByRole("combobox", { name: "Availability", exact: true }).click();
    await partner.page.getByRole("option", { name: "Appear offline", exact: true }).click();
    await expect(profile.getByRole("img", { name: "Offline", exact: true })).toBeVisible();
  } finally {
    await save(actors.partner, reset);
  }
});
