import { conversation, test, visit } from "../../test-support/fixtures";
import { expect } from "@playwright/test";

test("withdrawing partner sharing removes live availability from an open member list", async ({
  actors,
  partnerAccount,
  client,
}) => {
  const reset = {
    organizationId: partnerAccount.organizationId,
    mode: "automatic",
    expiresAt: null,
    sharing: true,
    partnerSharing: true,
  };
  try {
    const saved = await partnerAccount.request.patch("/api/v1/presence/preferences", {
      data: { ...reset, mode: "away" },
    });
    expect(saved.ok()).toBe(true);
    const channel = await conversation(
      actors.sender,
      [actors.member.email, partnerAccount.email],
      [partnerAccount],
    );
    const partner = await client(partnerAccount);
    await visit(partner, undefined, "/settings/user");
    const viewer = await client(actors.sender);
    await visit(viewer, channel.id);
    await viewer.page.getByRole("button", { name: "Members, 3 members", exact: true }).click();
    const members = viewer.page.getByRole("dialog", { name: "Members", exact: true });
    const row = members.getByRole("listitem").filter({ hasText: partnerAccount.name });
    const badge = row.getByRole("img", { name: "Away", exact: true });
    await expect(badge).toBeVisible();
    const privacy = partner.page.getByRole("region", { name: "Presence", exact: true });
    await privacy.getByRole("switch", { name: "With channel partners", exact: true }).click();
    await expect(row.getByRole("img", { name: "Offline", exact: true })).toBeVisible();
    await expect(badge).toHaveCount(0);
  } finally {
    const restored = await partnerAccount.request.patch("/api/v1/presence/preferences", {
      data: reset,
    });
    expect(restored.ok()).toBe(true);
  }
});
