import { inviteMember, test } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("retrying activation opens the organization that was already created", async ({
  account,
  client,
}) => {
  const user = await client(account);
  const id = crypto.randomUUID();
  let activationFailures = 0;
  await user.page.goto("/onboarding");
  await user.page.route(
    "**/api/auth/organization/set-active",
    (route) => {
      activationFailures++;
      return route.abort();
    },
    { times: 1 },
  );
  await user.page.getByRole("button", { name: "Create a workspace", exact: true }).click();
  await user.page.getByLabel("Workspace name", { exact: true }).fill(`Retry ${id}`);
  await user.page.getByRole("button", { name: "Edit", exact: true }).click();
  await user.page.getByLabel("Workspace slug", { exact: true }).fill(`retry-${id}`);
  await user.page.getByRole("button", { name: "Create workspace", exact: true }).click();
  const retry = user.page
    .getByRole("button", { name: "Continue setup", exact: true })
    .or(user.page.getByRole("button", { name: `Retry ${id}`, exact: true }))
    .first();
  await expect(retry).toBeVisible();
  await expect.poll(() => activationFailures).toBe(1);
  await retry.click();
  await expect(
    user.page.getByRole("heading", { name: "Your workspace is ready", exact: true }),
  ).toBeVisible();
  const organizations = await user.page.request.get("/api/auth/organization/list");
  const created = (await organizations.json()).filter(
    (org: { slug: string }) => org.slug === `retry-${id}`,
  );
  expect(created).toHaveLength(1);
  const session = await user.page.request.get("/api/auth/get-session");
  expect((await session.json()).session.activeOrganizationId).toBe(created[0].id);
});

test("an accepted invitation can resume when workspace activation fails", async ({
  account,
  actors,
  client,
}) => {
  const { id } = await inviteMember(actors.sender, account.email);
  const user = await client(account);
  await user.page.goto(`/accept-invitation/${id}`);
  await user.page.route("**/api/auth/organization/set-active", (route) => route.abort(), {
    times: 1,
  });
  await user.page.getByRole("button", { name: "Accept invitation", exact: true }).click();
  await expect(
    user.page.getByRole("heading", { name: "Invitation accepted", exact: true }),
  ).toBeVisible();
  await expect(user.page.getByRole("alert")).toBeVisible();
  await user.page.getByRole("button", { name: "Continue setup", exact: true }).click();
  await expect(
    user.page.getByRole("link", { name: "Open Substrate", exact: true }),
  ).toHaveAttribute(
    "href",
    `substrate-dev://open/messages?workspaceId=${actors.sender.organizationId}`,
  );
});
