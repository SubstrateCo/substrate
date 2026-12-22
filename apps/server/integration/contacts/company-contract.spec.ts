import { result } from "../test-support/api";
import { readContactRecord, writeContactRecord } from "../test-support/contacts";
import { appOrigin } from "../test-support/environment";
import { test } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("company contracts and member edits survive disabling Tables", async ({
  actors: { owner: sharedOwner, member: sharedMember },
  workspace,
}) => {
  const [owner, member] = await workspace(sharedOwner, sharedMember);
  const fields = {
    name: "Core company",
    website: "https://company.example.test",
    domain: "company.example.test",
    summary: "Original summary",
  };
  const company = await result<{ entityId: string }>(
    await writeContactRecord(owner, { action: "createCompany", ...fields }),
  );
  const expected = {
    ...fields,
    entityId: company.entityId,
    entityType: "company",
    organizationId: owner.organizationId,
    archivedAt: null,
  };
  // Exact equality catches internal field storage or definition metadata leaking into HTTP.
  expect(company).toEqual(expected);
  const detail = (actor: typeof owner) =>
    readContactRecord(actor, "company", { entityId: company.entityId }).then(
      result<{ company: typeof expected }>,
    );

  await result(
    await owner.request.patch("/api/v1/organizations/apps", {
      headers: { origin: appOrigin },
      data: {
        organizationId: owner.organizationId,
        enabledApps: ["messages", "contacts", "interactions", "agents", "files"],
      },
    }),
  );
  const updated = { ...fields, name: "Renamed core company", summary: "Member edit" };
  expect(
    await result(
      await writeContactRecord(member, {
        action: "updateCompany",
        entityId: company.entityId,
        ...updated,
      }),
    ),
  ).toEqual({ ...expected, ...updated });
  const read = await detail(member);
  expect(Object.keys(read).sort()).toEqual(["company", "contacts", "level"]);
  expect(read.company).toEqual({ ...expected, ...updated });
  expect(
    await result(await readContactRecord(member, "companies", { search: updated.name })),
  ).toEqual([
    {
      entityId: company.entityId,
      name: updated.name,
      domain: fields.domain,
      archivedAt: null,
    },
  ]);
});
