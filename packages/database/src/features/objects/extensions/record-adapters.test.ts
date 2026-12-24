import { columnDefinition } from "@substrate/contracts/objects/fields";

import { organizationApps } from "../../../core/apps/schema";
import { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, AppDisabledError } from "../../../errors";
import { setupDatabase } from "../../../testing/database/database";
import { recordFixtures } from "../../../testing/records";
import { rejection } from "../../../testing/rejection";
import { provisionExtensionFields } from "./catalog";
import { patchObjectExtensions } from "./repository";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const context = () =>
  new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
const field = (type: "company" | "project") =>
  columnDefinition.parse({
    id: crypto.randomUUID(),
    name: type,
    type: "record",
    types: [type],
    multiple: false,
  });

test("real related() follows extension cells once in both directions and rechecks grants and apps", async () => {
  await f.verifyEmails();
  const ctx = context();
  const company = await recordFixtures.company(ctx);
  const project = await recordFixtures.project(ctx);
  const first = field("project");
  const second = field("project");
  const inverse = field("company");
  for (const [objectKey, fields] of [
    ["company", [first, second]],
    ["project", [inverse]],
  ] as const) {
    await provisionExtensionFields(ctx, {
      objectKey,
      owner: "workspace",
      expectedSchemaVersion: 0,
      fields: [...fields],
    });
  }
  await patchObjectExtensions(ctx, {
    objectKey: "company",
    entityId: company.entityId,
    expectedSchemaVersion: 1,
    expectedVersion: 0,
    set: { [first.id]: [project.entityId], [second.id]: [project.entityId] },
  });
  await patchObjectExtensions(ctx, {
    objectKey: "project",
    entityId: project.entityId,
    expectedSchemaVersion: 1,
    expectedVersion: 0,
    set: { [inverse.id]: [company.entityId] },
  });
  const edges = async (userId: string, entityId: string) => {
    const result = await f.context(userId).related(entityId);
    return result
      .structure!.items.filter(
        (item) =>
          item.relation === "extension_reference" || item.relation === "referenced_by_extension",
      )
      .map((item) => ({ entityId: item.entityId, relation: item.relation }))
      .sort((a, b) => a.relation.localeCompare(b.relation));
  };
  const expected = (entityId: string) => [
    { entityId, relation: "extension_reference" },
    { entityId, relation: "referenced_by_extension" },
  ];
  expect(await edges("alice", company.entityId)).toEqual(expected(project.entityId));
  expect(await edges("alice", project.entityId)).toEqual(expected(company.entityId));
  expect((await f.context().related(company.entityId)).links!.items).toEqual([]);
  expect(await edges("bob", company.entityId)).toEqual([]);
  expect(await rejection(edges("bob", project.entityId))).toBeInstanceOf(AccessDeniedError);

  await f.forActor(f.alice).projects.share(project.entityId, f.bob, "view");
  expect(await edges("bob", company.entityId)).toEqual(expected(project.entityId));
  expect(await edges("bob", project.entityId)).toEqual(expected(company.entityId));
  await f.forActor(f.alice).projects.revoke(project.entityId, f.bob);
  expect(await edges("bob", company.entityId)).toEqual([]);

  await f.db
    .update(organizationApps)
    .set({ enabled: false })
    .where(eq(organizationApps.appId, "tasks"));
  expect(await edges("alice", company.entityId)).toEqual([]);
  expect(await rejection(edges("alice", project.entityId))).toBeInstanceOf(AppDisabledError);
  expect(await rejection(f.context("outsider", f.orgB).related(company.entityId))).toBeInstanceOf(
    AccessDeniedError,
  );
});
