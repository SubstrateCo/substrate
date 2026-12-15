import { provisionWorkspaceSession } from "../../../../server/integration/test-support/organizations";
import { conversation, test, visit, type Actor } from "../../test-support/fixtures";
import { captureScreenshot } from "../../test-support/screenshots";
import { expect } from "@playwright/test";

test("a partner sees global availability without access to the workspace supplying activity", async ({
  account,
  partnerAccount,
  client,
  freshSession,
}) => {
  const channel = await conversation(account, [partnerAccount.email], [partnerAccount]);
  const otherSession = await freshSession(account);
  const privateName = `Private workspace ${crypto.randomUUID()}`;
  const privateWorkspace = await provisionWorkspaceSession(
    otherSession.request,
    privateName,
    `presence-${crypto.randomUUID()}`,
  );
  const elsewhere: Actor = {
    ...otherSession,
    organizationId: privateWorkspace.id,
    organizationName: privateName,
    state: await otherSession.request.storageState(),
  };
  const subject = await client(elsewhere);
  const partner = await client(partnerAccount);
  // There is deliberately no subject connection in the channel's host workspace.
  await visit(subject);
  await visit(partner, channel.id);
  await partner.page.getByRole("button", { name: "Members, 2 members", exact: true }).click();
  const members = partner.page.getByRole("dialog", { name: "Members", exact: true });
  const person = members.getByRole("listitem").filter({ hasText: account.name });
  await expect(person.getByRole("img", { name: "Active", exact: true })).toBeVisible();
  await expect(partner.page.getByText(privateName, { exact: true })).toHaveCount(0);
  const inaccessible = await partnerAccount.request.get("/api/v1/organizations/current", {
    params: { organizationId: privateWorkspace.id },
  });
  expect(inaccessible.status(), "Presence does not grant access to the source workspace").toBe(403);
  await captureScreenshot(partner.page, "presence-global-partner");

  await subject.page
    .getByRole("button", { name: `Signed in as ${account.name}`, exact: true })
    .click();
  const profile = subject.page.getByRole("dialog", { name: "User actions", exact: true });
  await profile.getByRole("combobox", { name: "Availability", exact: true }).click();
  await subject.page.getByRole("option", { name: "Appear offline", exact: true }).click();
  await expect(person.getByRole("img", { name: "Offline", exact: true })).toBeVisible();

  const preference = await account.request.get("/api/v1/presence/preferences", {
    params: { organizationId: account.organizationId },
  });
  expect(preference.ok()).toBe(true);
  expect((await preference.json()).data.preferences.mode).toBe("offline");
});
