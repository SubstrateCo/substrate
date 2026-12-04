import { result } from "../../../../server/integration/test-support/api";
import { provisionVerifiedAccount } from "../../../../server/integration/test-support/auth";
import { uploadPicture } from "../../../../server/integration/test-support/files";
import { Mailpit } from "../../../../server/integration/test-support/mailpit";
import { inviteMember, post, test, visit } from "../../test-support/fixtures";
import { captureScreenshot } from "../../test-support/screenshots";
import { expect } from "@playwright/test";

test("DMs keep presence on initials and photos while groups use a single group icon", async ({
  account,
  playwright,
  client,
}) => {
  test.setTimeout(60_000);
  const requests = await Promise.all(
    ["Olivia Chen", "Noah Williams", "Amelia Patel", "Leo Martin", "Sofia Garcia"].map(
      async (name) => {
        const request = await playwright.request.newContext({
          baseURL: process.env.PLAYWRIGHT_API_URL,
          extraHTTPHeaders: { origin: process.env.PLAYWRIGHT_BASE_URL! },
        });
        return { request, name, email: `avatar-${crypto.randomUUID()}@example.test` };
      },
    ),
  );
  try {
    await Promise.all(
      requests.map(async ({ request, name, email }) => {
        await provisionVerifiedAccount({ request }, new Mailpit(request), {
          name,
          email,
          password: `Avatar-${crypto.randomUUID()}!`,
        });
        const invitation = await inviteMember(account, email);
        const accepted = await request.post("/api/auth/organization/accept-invitation", {
          data: { invitationId: invitation.id },
        });
        expect(accepted.ok()).toBe(true);
      }),
    );
    const dm = await post<{ id: string }>(account, "messaging/conversations", {
      kind: "dm",
      emails: [requests[0]!.email],
    });
    await Promise.all(
      [
        { name: "Design catch-up", count: 2 },
        { name: "Launch team", count: 4 },
        { name: "Product planning", count: 5 },
      ].map(({ name, count }) =>
        post<{ id: string }>(account, "messaging/conversations", {
          kind: "group",
          name,
          emails: requests.slice(0, count).map(({ email }) => email),
        }),
      ),
    );
    await post(account, "messaging/messages", {
      conversationId: dm.id,
      body: "The updated designs are ready. Shall we review them this afternoon?",
    });
    const user = await client(account);
    await visit(user, dm.id);
    const sidebar = user.page.getByRole("complementary", { name: "Conversations", exact: true });
    const partner = sidebar.getByRole("link").filter({ hasText: "Olivia Chen" });
    const header = user.page.getByRole("heading").filter({ hasText: "Olivia Chen" });
    await expect(partner.locator("[data-slot=avatar]")).toHaveCount(1);
    await expect(partner.getByRole("img", { name: "Offline", exact: true })).toBeVisible();
    await expect(header.getByRole("img", { name: "Offline", exact: true })).toBeVisible();
    await captureScreenshot(user.page, "dm-profile-avatar");

    for (const [index, name] of ["Design catch-up", "Launch team", "Product planning"].entries()) {
      const row = sidebar.getByRole("link", { name, exact: true });
      await expect(row.locator(".lucide-users")).toBeVisible();
      await expect(row.locator("[data-slot=avatar]")).toHaveCount(0);
      await row.click();
      const header = user.page.getByRole("heading", { name, exact: true });
      await expect(header.locator(".lucide-users")).toBeVisible();
      await expect(header.locator("[data-slot=avatar]")).toHaveCount(0);
      await expect(
        user.page.getByRole("button", {
          name: `Members, ${[3, 5, 6][index]} members`,
          exact: true,
        }),
      ).toBeVisible();
      await captureScreenshot(user.page, `dm-group-${[3, 5, 6][index]}-members`);
    }
    const { url: image } = await result<{ url: string }>(
      await uploadPicture(requests[0]!, "avatar"),
    );
    const updated = await requests[0]!.request.post("/api/auth/update-user", { data: { image } });
    expect(updated.ok()).toBe(true);
    await visit(user, dm.id);
    await expect(partner.locator("[data-slot=avatar-image]")).toHaveAttribute("src", image);
    await expect(header.locator("[data-slot=avatar-image]")).toHaveAttribute("src", image);
    await expect(partner.getByRole("img", { name: "Offline", exact: true })).toBeVisible();
    await expect(header.getByRole("img", { name: "Offline", exact: true })).toBeVisible();
  } finally {
    await Promise.all(requests.map(({ request }) => request.dispose()));
  }
});
