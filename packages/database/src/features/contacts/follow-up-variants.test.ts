import { columnDefinition } from "@substrate/contracts/objects/fields";
import type { VariantCatalog } from "@substrate/contracts/objects/variants";

import { RepositoryContext } from "../../core/repository-context";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { provisionExtensionFields } from "../objects/extensions/catalog";
import { readObjectExtensions } from "../objects/extensions/repository";
import { publishVariantCatalog } from "../objects/variants/catalog";
import { readVariantMetadata } from "../objects/variants/records";
import { expect, test } from "bun:test";

const f = setupDatabase();

test.each([true, false])(
  "Follow-ups preserve variants, extensions and source provenance with explicit selection %s",
  async (explicit) => {
    const a = f.forActor(f.alice);
    const ctx = new RepositoryContext(f.db, {
      organizationId: f.orgA,
      actorEntityId: f.alice,
      userId: "alice",
    });
    const project = await a.projects.create({ name: "Renewal follow-ups" });
    const company = await a.companies.createCompany({ name: "Customer" });
    const field = columnDefinition.parse({
      id: crypto.randomUUID(),
      name: "Renewal region",
      type: "text",
    });
    await provisionExtensionFields(ctx, {
      objectKey: "task",
      owner: "workspace",
      expectedSchemaVersion: 0,
      fields: [field],
    });
    const variantId = crypto.randomUUID();
    const scope = { objectKey: "task" as const, scopeId: project.entityId };
    const catalog: VariantCatalog = {
      defaultVariantId: variantId,
      variants: [
        {
          id: variantId,
          name: "Renewal follow-up",
          fields: [{ fieldId: field.id, required: true, defaultValue: "EMEA" }],
        },
      ],
      lifecycles: [],
    };
    await publishVariantCatalog(ctx, scope, 0, catalog);
    const input = {
      entityId: company.entityId,
      projectEntityId: project.entityId,
      requestId: crypto.randomUUID(),
      title: "Review renewal",
      consentToTaskAudience: true,
      ...(explicit && { variant: { variantId, expectedRevision: 1, expectedVersion: 0 } }),
      variantExtensions: {
        expectedSchemaVersion: 1,
        expectedVersion: 0,
        set: { [field.id]: "APAC" },
      },
    };
    const task = await a.contactRecords.createFollowUp(input);
    expect((await readVariantMetadata(ctx, scope, task.entityId))?.selection).toMatchObject({
      variantId,
      version: 1,
    });
    expect(
      await readObjectExtensions(ctx, { objectKey: "task", entityId: task.entityId }),
    ).toMatchObject({
      values: { [field.id]: "APAC" },
      version: 1,
    });
    expect((await a.contactRecords.createFollowUp(input)).entityId).toBe(task.entityId);
    expect(
      (await a.contactRecords.followUps(company.entityId)).tasks.map(({ entityId }) => entityId),
    ).toEqual([task.entityId]);
    expect(await a.links.list(task.entityId)).toContainEqual(
      expect.objectContaining({
        sourceEntityId: task.entityId,
        targetEntityId: company.entityId,
        relationType: "created_from",
      }),
    );
    expect(
      await rejection(
        a.contactRecords.createFollowUp({
          ...input,
          variantExtensions: { ...input.variantExtensions, set: { [field.id]: "EMEA" } },
        }),
      ),
    ).toMatchObject({ name: "ConflictError" });
    if (explicit)
      expect(
        await rejection(a.contactRecords.createFollowUp({ ...input, variant: undefined })),
      ).toMatchObject({
        name: "ConflictError",
      });
  },
);
