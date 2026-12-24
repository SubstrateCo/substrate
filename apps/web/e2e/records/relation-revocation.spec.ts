import type { CreateRelationFieldInput } from "@substrate/contracts/objects/relations";

import { result } from "../../../server/integration/test-support/api";
import { createContactRecord } from "../../../server/integration/test-support/contacts";
import { provisionWorkspaceSession } from "../../../server/integration/test-support/organizations";
import { post, test, visit, type Actor, type Client } from "../test-support/fixtures";
import { detail, project, share } from "../test-support/tasks";
import { expect } from "@playwright/test";

async function relatedProjects(owner: Actor, member: Actor) {
  const { organizationId, request } = owner;
  const name = `Northstar ${crypto.randomUUID().slice(-8)}`;
  const company = await createContactRecord(owner, { action: "createCompany", name });
  const restricted = await project(owner);
  const retained = await project(owner);
  const projects = [restricted, retained];
  const work = crypto.randomUUID();
  const customer = crypto.randomUUID();

  async function define({ objectKey, field, expectedSchemaVersion }: CreateRelationFieldInput) {
    return result<{ schemaVersion: number }>(
      await request.post("/api/v1/objects/relation-fields", {
        data: { organizationId, objectKey, field, expectedSchemaVersion },
      }),
    );
  }
  async function link(
    objectKey: "company" | "project",
    entityId: string,
    expectedSchemaVersion: number,
    field: string,
    ids: string[],
  ) {
    await result(
      await request.patch("/api/v1/objects/relations", {
        data: {
          organizationId,
          objectKey,
          entityId,
          expectedSchemaVersion,
          expectedVersion: 0,
          expectedValues: { [field]: [] },
          set: { [field]: ids },
        },
      }),
    );
  }
  const relation = await define({
    objectKey: "company",
    expectedSchemaVersion: 0,
    field: { id: work, name: "Work", type: "record", targetObjectKey: "project", multiple: true },
  });
  const lookup = await define({
    objectKey: "company",
    expectedSchemaVersion: relation.schemaVersion,
    field: {
      id: crypto.randomUUID(),
      name: "Work names",
      type: "lookup",
      referenceFieldId: work,
      targetFieldId: "name",
    },
  });
  const inverse = await define({
    objectKey: "project",
    expectedSchemaVersion: 0,
    field: {
      id: customer,
      name: "Customer",
      type: "record",
      targetObjectKey: "company",
      multiple: false,
    },
  });
  const projectIds = projects.map(({ entityId }) => entityId);
  await link("company", company.entityId, lookup.schemaVersion, work, projectIds);
  for (const { entityId } of projects) {
    await link("project", entityId, inverse.schemaVersion, customer, [company.entityId]);
    await share(owner, entityId, member.name, "view");
  }
  const { actors } = await detail(owner, restricted.entityId);
  const actor = actors.find((candidate) => candidate.name === member.name)!;
  const revoke = () =>
    post(owner, "tasks/mutations", {
      organizationId,
      action: "revoke",
      projectEntityId: restricted.entityId,
      actorEntityId: actor.entityId,
    });
  return { company, name, restricted, retained, revoke };
}

async function switchWorkspace(user: Client, destination: string) {
  const { page } = user;
  await page.getByRole("button", { name: /^Switch workspace, current:/ }).click();
  const since = user.events.length;
  await page.getByRole("menuitem", { name: destination, exact: true }).click();
  await expect(
    page.getByRole("button", { name: `Switch workspace, current: ${destination}` }),
  ).toBeVisible();
  await user.waitForEvent(since, (event) => event.type === "ready", "New workspace connected");
}

for (const away of [false, true])
  test(`project revocation ${away ? "while away" : "on an open company"} removes the relation, lookup and backlink`, async ({
    actors,
    client,
  }) => {
    if (away) test.setTimeout(30_000);
    const { sender, member } = actors;
    const { company, name, restricted, retained, revoke } = await relatedProjects(sender, member);
    const second = `Second ${crypto.randomUUID()}`;
    if (away) {
      await provisionWorkspaceSession(member.request, second, `second-${crypto.randomUUID()}`);
      const activated = await member.request.post("/api/auth/organization/set-active", {
        data: { organizationId: member.organizationId },
      });
      expect(activated.ok()).toBe(true);
      member.state = await member.request.storageState();
    }
    const user = await client(member);
    const { page } = user;
    await visit(user, undefined, "/contacts", { section: "companies", recordId: company.entityId });
    const origin = await page.evaluate(() => performance.timeOrigin);
    const panel = page.getByRole("dialog", { name: "Company", exact: true });
    const field = (label: string) =>
      panel
        .locator("dl")
        .filter({ has: page.getByText(label, { exact: true }) })
        .locator("dd");
    const related = panel.getByRole("region", { name: "People", exact: true });
    const backlink = related.getByRole("listitem").filter({ hasText: "Referenced by extension" });
    async function visible(title: string) {
      await expect(field("Work").getByRole("link", { name: title, exact: true })).toBeVisible();
      await expect(field("Work names").getByText(title, { exact: true })).toBeVisible();
      await expect(backlink.getByRole("link", { name: title, exact: true })).toBeVisible();
    }
    await visible(restricted.name);
    await visible(retained.name);
    if (away) {
      await page.keyboard.press("Escape");
      await expect(panel).toHaveCount(0);
      await switchWorkspace(user, second);
    }
    await revoke();
    if (away) {
      // A stale cached title must not flash before the fresh reads finish.
      await page.evaluate((title) => {
        const observer = new MutationObserver(() => {
          if (document.body.textContent.includes(title)) {
            performance.mark("revoked-project-rendered");
            observer.disconnect();
          }
        });
        observer.observe(document.body, { childList: true, subtree: true, characterData: true });
      }, restricted.name);
      await switchWorkspace(user, member.organizationName);
      await page.getByRole("button", { name: "Search", exact: true }).click();
      await page.getByRole("combobox", { name: "Search workspace" }).fill(name);
      await page
        .getByRole("region", { name: "Workspace search" })
        .getByRole("link")
        .filter({ hasText: name })
        .click();
    }
    await expect(field("Work names")).toHaveText(retained.name);
    await visible(retained.name);
    await expect(panel.getByText(restricted.name, { exact: true })).toHaveCount(0);
    await expect(panel.locator(`a[href*="${restricted.entityId}"]`)).toHaveCount(0);
    if (away)
      expect(
        await page.evaluate(() => performance.getEntriesByName("revoked-project-rendered").length),
      ).toBe(0);
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(origin);
  });
