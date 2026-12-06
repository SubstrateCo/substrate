import { coreAppIds } from "@substrate/contracts/apps";

import { result } from "../../../server/integration/test-support/api";
import { inviteMember, test, visit, type Actor } from "../test-support/fixtures";
import { captureScreenshot } from "../test-support/screenshots";
import { expect, type Page } from "@playwright/test";

async function enable(actor: Actor) {
  const response = await actor.request.patch("/api/v1/organizations/apps", {
    data: {
      organizationId: actor.organizationId,
      enabledApps: [...coreAppIds, "tasks", "crm", "tables", "interfaces"],
    },
  });
  expect(response.ok()).toBe(true);
}

async function create(actor: Actor, kind: "table" | "interface" | "folder") {
  await enable(actor);
  const names = { table: "Launch tracker", interface: "Launch overview", folder: "Launch files" };
  const name = `${names[kind]} ${crypto.randomUUID().slice(-6)}`;
  const path =
    kind === "folder"
      ? "file-library/folders"
      : `${kind === "table" ? "tables" : "interfaces"}/mutations`;
  const inputs = {
    folder: { name },
    table: { action: "createTable", name, columns: [] },
    interface: {
      action: "createInterface",
      name,
      definition: {
        spec: {
          root: "text",
          elements: { text: { type: "Text", props: { text: "Ready for launch." } } },
        },
      },
    },
  };
  const record = await result<{ entityId: string }>(
    await actor.request.post(`/api/v1/${path}`, {
      data: {
        organizationId: actor.organizationId,
        requestId: crypto.randomUUID(),
        ...inputs[kind],
      },
    }),
  );
  return { ...record, name };
}

async function choose(page: Page, name: string) {
  await page.getByRole("combobox", { name: "Add people", exact: true }).fill(name);
  await page.getByRole("option").filter({ hasText: name }).click();
}

// Selects the person by email after checking that an unfinished search cannot continue.
async function chooseAfterUnfinishedSearch(page: Page, person: Actor) {
  const input = page.getByRole("combobox", { name: "Add people", exact: true });
  await input.fill("outside@example.test");
  await expect(page.getByRole("option", { name: /Invite/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Review access", exact: true }).click();
  await expect(input).toHaveAttribute("aria-invalid", "true");
  await expect(
    page.getByText("Choose a person from the list, or clear your search.", { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Change access?", exact: true })).toHaveCount(0);
  await input.fill(person.email);
  await expect(input).not.toHaveAttribute("aria-invalid", "true");
  await page.getByRole("option").filter({ hasText: person.name }).click();
  await expect(
    page.getByRole("button", { name: `Remove ${person.name}`, exact: true }),
  ).toBeVisible();
}

for (const kind of ["table", "interface", "folder"] as const) {
  test(`consistent sharing: ${kind} shows access, confirms changes, and supports read-only viewers`, async ({
    actors,
    client,
  }) => {
    const record = await create(actors.sender, kind);
    const owner = await client(actors.sender);
    const locations = {
      table: { pathname: "/tables", params: { tableId: record.entityId } },
      interface: { pathname: "/interfaces", params: { interfaceId: record.entityId } },
      folder: { pathname: "/files", params: { record: record.entityId } },
    };
    const { pathname, params } = locations[kind];
    await visit(owner, undefined, pathname, params);
    if (kind === "folder")
      await owner.page.getByRole("button", { name: "View access", exact: true }).click();
    else await owner.page.getByRole("button", { name: "Share", exact: true }).click();
    const sharing = owner.page.getByRole("dialog", { name: `Share ${record.name}`, exact: true });
    const list = sharing.getByRole("list", { name: "People with access", exact: true });
    await expect(list.getByText(actors.sender.name, { exact: true })).toBeVisible();
    await expect(list.getByText("Only owner", { exact: false })).toBeVisible();
    await expect(
      list.getByRole("button", { name: `Remove ${actors.sender.name}’s access`, exact: true }),
    ).toHaveCount(0);
    await captureScreenshot(owner.page, `sharing-${kind}-desktop`);
    if (kind === "table")
      await test.step("unfinished searches cannot grant access or invite an external email", () =>
        chooseAfterUnfinishedSearch(owner.page, actors.member));
    else await choose(owner.page, actors.member.name);
    await sharing.getByRole("button", { name: "Review access", exact: true }).click();
    const confirm = owner.page.getByRole("dialog", { name: "Change access?", exact: true });
    await expect(confirm).toContainText(actors.member.name);
    await confirm.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(list.getByText(actors.member.name, { exact: true })).toHaveCount(0);
    await sharing.getByRole("button", { name: "Review access", exact: true }).click();
    await confirm.getByRole("button", { name: "Share", exact: true }).click();
    const row = list.getByRole("listitem").filter({ hasText: actors.member.name });
    await expect(row).toContainText("Can view");
    await expect(sharing).toBeVisible();
    await expect(
      sharing.getByRole("button", { name: `Remove ${actors.member.name}`, exact: true }),
    ).toHaveCount(0);
    await sharing.getByRole("button", { name: "Close", exact: true }).click();
    await owner.page.setViewportSize({ width: 390, height: 844 });
    await owner.page
      .getByRole("button", { name: kind === "folder" ? "View access" : "Share", exact: true })
      .click();
    await captureScreenshot(owner.page, `sharing-${kind}-narrow`);
    const box = await sharing.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(390);
    await sharing.getByRole("button", { name: "Close", exact: true }).click();

    const viewer = await client(actors.member);
    await visit(viewer, undefined, pathname, params);
    await viewer.page.getByRole("button", { name: "View access", exact: true }).click();
    const readOnly = viewer.page.getByRole("dialog", {
      name: `${record.name} access`,
      exact: true,
    });
    await expect(readOnly.getByRole("list", { name: "People with access" })).toContainText(
      actors.sender.name,
    );
    await expect(readOnly.getByRole("combobox")).toHaveCount(0);
    await expect(readOnly.getByRole("button", { name: /Remove .*access/ })).toHaveCount(0);
    await captureScreenshot(viewer.page, `sharing-${kind}-read-only`);
    await readOnly.getByRole("button", { name: "Close", exact: true }).click();

    await owner.page
      .getByRole("button", { name: kind === "folder" ? "View access" : "Share", exact: true })
      .click();
    await row
      .getByRole("combobox", { name: `${actors.member.name} permission`, exact: true })
      .click();
    await owner.page.getByRole("option", { name: "Can edit", exact: true }).click();
    await confirm.getByRole("button", { name: "Share", exact: true }).click();
    await expect(row).toContainText("Can edit");
    await row.hover();
    await row
      .getByRole("button", { name: `Remove ${actors.member.name}’s access`, exact: true })
      .click();
    const removal = owner.page.getByRole("dialog", { name: "Remove direct access?", exact: true });
    await removal.getByRole("button", { name: "Remove access", exact: true }).click();
    // The open confirmation hides the access list, so wait for the removal to finish first.
    await expect(sharing.getByRole("status")).toHaveText("Direct access removed.");
    await expect(removal).toHaveCount(0);
    await expect(row).toHaveCount(0);

    if (kind === "folder")
      await test.step("inherited folder access points to its access owner", async () => {
        const child = await result<{ entityId: string; name: string }>(
          await actors.sender.request.post("/api/v1/file-library/folders", {
            data: {
              organizationId: actors.sender.organizationId,
              requestId: crypto.randomUUID(),
              name: "Research notes",
              parentFolderId: record.entityId,
            },
          }),
        );
        await visit(owner, undefined, "/files", { record: child.entityId });
        await owner.page.getByRole("button", { name: "View access", exact: true }).click();
        const access = owner.page.getByRole("dialog", {
          name: "Research notes access",
          exact: true,
        });
        await expect(access.getByRole("list", { name: "People with access" })).toContainText(
          actors.sender.name,
        );
        await expect(access.getByRole("combobox")).toHaveCount(0);
        await captureScreenshot(owner.page, "sharing-folder-inherited");
        await access.getByRole("link", { name: /Open folder to manage access/ }).click();
        await expect(
          owner.page.getByRole("heading", { name: record.name, exact: true }),
        ).toBeVisible();
        await expect(access).toHaveCount(0);
      });
  });
}

test("consistent sharing: multi-person partial failure keeps only unfinished people for retry", async ({
  actors,
  account,
  client,
}) => {
  test.setTimeout(30_000);
  const invite = await inviteMember(actors.sender, account.email);
  expect(
    (
      await account.request.post("/api/auth/organization/accept-invitation", {
        data: { invitationId: invite.id },
      })
    ).ok(),
  ).toBe(true);
  const record = await create(actors.sender, "table");
  const owner = await client(actors.sender);
  await visit(owner, undefined, "/tables", { tableId: record.entityId });
  await owner.page.getByRole("button", { name: "Share", exact: true }).click();
  await choose(owner.page, actors.member.name);
  await choose(owner.page, account.name);
  await captureScreenshot(owner.page, "sharing-multiple-selected");
  const requests: string[] = [];
  let fail = true;
  await owner.page.route("**/api/v1/tables/mutations", async (route) => {
    const data = route.request().postDataJSON();
    if (data.action !== "shareTable") return route.continue();
    requests.push(data.actorEntityId);
    if (requests.length === 2 && fail) {
      fail = false;
      await route.abort("failed");
    } else await route.continue();
  });
  await owner.page.getByRole("button", { name: "Review access", exact: true }).click();
  const confirm = owner.page.getByRole("dialog", { name: "Change access?", exact: true });
  await confirm.getByRole("button", { name: "Share", exact: true }).click();
  await expect(confirm.getByRole("alert")).toBeVisible();
  await expect(confirm).not.toContainText(actors.member.name);
  await expect(confirm).toContainText(account.name);
  await captureScreenshot(owner.page, "sharing-partial-failure");
  await confirm.getByRole("button", { name: "Share", exact: true }).click();
  await expect(confirm).toHaveCount(0);
  const list = owner.page.getByRole("list", { name: "People with access", exact: true });
  await expect(list).toContainText(actors.member.name);
  await expect(list).toContainText(account.name);
  expect(requests).toHaveLength(3);
  expect(requests[2]).toBe(requests[1]);
  expect(requests[2]).not.toBe(requests[0]);
});
