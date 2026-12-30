import { coreAppIds } from "@substrate/contracts/apps";
import type { InterfaceSummary } from "@substrate/contracts/interfaces";

import { result } from "../../../server/integration/test-support/api";
import { seeded, write } from "../tables/test-support";
import { test, visit } from "../test-support/fixtures";
import { expect } from "@playwright/test";
import { randomUUID } from "node:crypto";

test("share preflight blocks missing table sources without silent grants, and revocation clears private snapshots", async ({
  actors,
  client,
}) => {
  const enable = await actors.sender.request.patch("/api/v1/organizations/apps", {
    data: {
      organizationId: actors.sender.organizationId,
      enabledApps: [...coreAppIds, "tables"],
    },
  });
  expect(enable.ok()).toBe(true);

  const { table, text } = await seeded(actors.sender);
  const memberCurrent = await result<{ actorId: string }>(
    await actors.member.request.get(
      `/api/v1/organizations/current?organizationId=${encodeURIComponent(actors.member.organizationId)}`,
    ),
  );

  const secretBanner = `Private board ${randomUUID().slice(-6)}`;
  const created = await result<InterfaceSummary>(
    await actors.sender.request.post("/api/v1/interfaces", {
      data: {
        organizationId: actors.sender.organizationId,
        requestId: randomUUID(),
        name: `Operations ${randomUUID().slice(-6)}`,
        description: "Source-gated view",
        definition: {
          sources: [{ key: "items", tableId: table.entityId, columns: [text], optional: false }],
          root: {
            id: "root",
            type: "Stack",
            props: {},
            children: [
              { id: "heading", type: "Heading", props: { text: secretBanner }, children: [] },
            ],
          },
        },
      },
    }),
  );

  const owner = await client(actors.sender);
  await visit(owner, undefined, "/interfaces", { interfaceId: created.interfaceId });
  await expect(owner.page.getByText(secretBanner, { exact: true })).toBeVisible();

  await owner.page.getByRole("button", { name: "Share", exact: true }).click();
  const sheet = owner.page.getByRole("dialog", { name: `Share ${created.name}`, exact: true });
  await sheet.getByRole("combobox", { name: "Person", exact: true }).click();
  await owner.page.getByRole("option", { name: new RegExp(actors.member.name) }).click();

  await expect(sheet.getByText(table.name, { exact: true })).toBeVisible();
  await expect(
    sheet.getByText(/exposes the entire table, including rows and columns outside this interface/i),
  ).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Share interface", exact: true })).toBeDisabled();

  // Grant view access on the source table explicitly, then recheck preflight.
  await write(actors.sender, {
    action: "shareTable",
    tableId: table.entityId,
    requestId: randomUUID(),
    actorEntityId: memberCurrent.actorId,
    level: "view",
  });
  await sheet.getByRole("button", { name: "Recheck access", exact: true }).click();
  await expect(sheet.getByRole("button", { name: "Share interface", exact: true })).toBeEnabled();
  await sheet.getByRole("button", { name: "Share interface", exact: true }).click();
  const confirm = owner.page.getByRole("dialog", { name: `Share ${created.name}?`, exact: true });
  await confirm.getByRole("button", { name: "Share interface", exact: true }).click();
  await expect(sheet.getByText(`Updated access for ${actors.member.name}.`)).toBeVisible();

  // Viewer opens the shared interface and sees the live rendered snapshot.
  const viewer = await client(actors.member);
  await visit(viewer, undefined, "/interfaces", { interfaceId: created.interfaceId });
  await expect(viewer.page.getByText(secretBanner, { exact: true })).toBeVisible();
  await viewer.page.getByRole("button", { name: "View access", exact: true }).click();
  const access = viewer.page.getByRole("dialog", { name: `View access to ${created.name}` });
  await expect(access.getByText("Viewer", { exact: true })).toBeVisible();
  await expect(access.getByRole("combobox")).toHaveCount(0);

  // Revoke the viewer's source table access; the private snapshot must disappear without refreshing.
  await write(actors.sender, {
    action: "shareTable",
    tableId: table.entityId,
    requestId: randomUUID(),
    actorEntityId: memberCurrent.actorId,
    level: null,
  });
  await expect(viewer.page.getByText("Interface unavailable", { exact: true })).toBeVisible();
  await expect(access).toHaveCount(0);
  await expect(viewer.page.getByText(secretBanner, { exact: true })).toHaveCount(0);
});
