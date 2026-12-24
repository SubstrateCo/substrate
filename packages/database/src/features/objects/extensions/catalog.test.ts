import { columnDefinition } from "@substrate/contracts/objects/fields";

import { RepositoryContext } from "../../../core/repository-context";
import { measureDatabaseWork } from "../../../measurement";
import { setupDatabase } from "../../../testing/database/database";
import { loadExtensionSchemas, provisionExtensionFields, readExtensionSchema } from "./catalog";
import { expect, test } from "bun:test";

const f = setupDatabase();
const ctx = (organizationId = f.orgA, actorEntityId = f.alice) =>
  new RepositoryContext(f.db, { organizationId, actorEntityId, userId: "alice" });

test("batched catalog keeps field order, organization and empty revisions in one statement", async () => {
  const fields = [
    "00000000-0000-4000-8000-000000000002",
    "00000000-0000-4000-8000-000000000001",
  ].map((id) => columnDefinition.parse({ id, name: id, type: "text" }));
  await provisionExtensionFields(ctx(), {
    objectKey: "company",
    owner: "workspace",
    expectedSchemaVersion: 0,
    fields,
  });
  await provisionExtensionFields(ctx(f.orgB, f.outsider), {
    objectKey: "company",
    owner: "foreign",
    expectedSchemaVersion: 0,
    fields: [{ ...fields[0]!, name: "Foreign field" }],
  });
  const measured = await measureDatabaseWork(() =>
    loadExtensionSchemas(ctx(), ["company", "task"]),
  );
  const company = measured.result.get("company")!;
  expect(company.fields.map(({ definition }) => definition.id)).toEqual(
    fields.map((field) => field.id).toSorted(),
  );
  expect(company.fields.every((field) => field.owner === "workspace")).toBe(true);
  expect(company.organizationId).toBe(f.orgA);
  expect(company.revision).toBe(1);
  expect(measured.result.get("task")).toEqual({
    organizationId: f.orgA,
    objectKey: "task",
    revision: 0,
    writeRevision: 0,
    retiredFieldIds: [],
    fields: [],
  });
  // The schema revision and fields must come from one statement snapshot for the entire batch.
  expect(measured.statements).toBe(1);
  expect(await readExtensionSchema(ctx(), "company")).toEqual(company);
});
