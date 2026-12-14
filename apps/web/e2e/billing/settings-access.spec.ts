import type { OrganizationRole } from "@substrate/contracts/auth/permissions";

import { test } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("members and admins cannot reach owner billing controls through settings or a direct URL", async ({
  actors: { sender, member },
  client,
}) => {
  const owner = await client(sender);
  await owner.page.goto("/settings/organization");
  await owner.page.getByRole("link", { name: "Billing", exact: true }).click();
  await expect(owner.page).toHaveURL(/\/settings\/organization\/billing$/);
  await expect(
    owner.page.getByRole("button", { name: "Set up billing", exact: true }),
  ).toBeVisible();

  const other = await client(member);
  await other.page.goto("/settings/organization/billing");
  await expect(other.page).toHaveURL(/\/settings\/organization\/apps$/);
  await expect(other.page.getByRole("link", { name: "Billing", exact: true })).toHaveCount(0);
  await expect(
    other.page.getByRole("button", { name: /^(Manage billing|Set up billing)$/ }),
  ).toHaveCount(0);

  const response = await sender.request.get("/api/auth/organization/get-full-organization", {
    params: { organizationId: sender.organizationId },
  });
  const organization: { members: { id: string; user: { email: string } }[] } =
    await response.json();
  const memberId = organization.members.find((row) => row.user.email === member.email)!.id;
  const setRole = (role: Exclude<OrganizationRole, "owner">) =>
    sender.request.post("/api/auth/organization/update-member-role", {
      headers: { origin: process.env.PLAYWRIGHT_BASE_URL! },
      data: { organizationId: sender.organizationId, memberId, role },
    });
  try {
    expect((await setRole("admin")).ok()).toBe(true);
    await other.page.goto("/settings/organization");
    await expect(other.page).toHaveURL(/\/settings\/organization\/?$/);
    await expect(other.page.getByRole("link", { name: "Billing", exact: true })).toHaveCount(0);
    await other.page.goto("/settings/organization/billing");
    await expect(other.page).toHaveURL(/\/settings\/organization\/apps$/);
    await expect(
      other.page.getByRole("button", { name: /^(Manage billing|Set up billing)$/ }),
    ).toHaveCount(0);
  } finally {
    expect((await setRole("member")).ok()).toBe(true);
  }
});
