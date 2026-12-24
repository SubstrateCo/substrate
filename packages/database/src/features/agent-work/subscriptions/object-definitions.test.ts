import { actors } from "../../../core/actors/schema";
import { RepositoryContext } from "../../../core/repository-context";
import { setupDatabase } from "../../../testing/database/database";
import { objectsRepository } from "../../objects/discovery";
import { provisionExtensionFields } from "../../objects/extensions/catalog";
import { compatibleBinding, objectDefinition } from "./object-definitions";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();
const ctx = (actorEntityId = f.alice, organizationId = f.orgA) =>
  new RepositoryContext(f.db, { organizationId, actorEntityId });

test("watch resolution rejects removed custom definitions and inactive actors", async () => {
  expect(await objectDefinition(ctx(), crypto.randomUUID())).toBeNull();
  await f.db
    .update(actors)
    .set({ disabledAt: new Date() })
    .where(and(eq(actors.organizationId, f.orgA), eq(actors.entityId, f.alice)));
  expect(await objectDefinition(ctx(), "company")).toBeNull();
  await f.db
    .update(actors)
    .set({ disabledAt: null })
    .where(and(eq(actors.organizationId, f.orgA), eq(actors.entityId, f.alice)));
  expect(await objectDefinition(ctx(), "company")).not.toBeNull();
});

test("watch and discovery share extension ownership and option codecs", async () => {
  const fieldId = crypto.randomUUID();
  const optionId = crypto.randomUUID();
  await provisionExtensionFields(ctx(), {
    objectKey: "company",
    owner: "review",
    expectedSchemaVersion: 0,
    fields: [
      {
        id: fieldId,
        name: "Stage",
        type: "select",
        options: [{ id: optionId, name: "Review" }],
      },
    ],
  });
  const discovered = await objectsRepository(ctx()).get({ kind: "builtin", key: "company" });
  const definition = (await objectDefinition(ctx(), "company"))!;
  const fields = [{ id: fieldId, type: "select" as const, owner: "review" }];
  expect(definition.fields).toContainEqual(fields[0]!);
  expect(discovered.fields).toContainEqual(expect.objectContaining(fields[0]!));
  expect(discovered.extensionRevision).toBe(1);
  expect(
    compatibleBinding(fields, [{ fieldId, operator: "equals", value: optionId }], definition),
  ).toBe(true);
  expect(
    compatibleBinding(
      fields,
      [
        {
          fieldId,
          operator: "equals",
          value: crypto.randomUUID(),
        },
      ],
      definition,
    ),
  ).toBe(false);
  expect(compatibleBinding([{ ...fields[0]!, owner: "other" }], [], definition)).toBe(false);
});
