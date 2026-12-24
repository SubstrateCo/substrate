import { columnDefinition } from "@substrate/contracts/objects/fields";

import { RepositoryContext } from "../../../core/repository-context";
import { setupDatabase } from "../../../testing/database/database";
import { recordFixtures } from "../../../testing/records";
import { provisionExtensionFields } from "./catalog";
import { patchObjectExtensions, queryObjectExtensions } from "./repository";
import { expect, test } from "bun:test";

const f = setupDatabase();
const ctx = () => new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });

test.each(["contact", "company", "contact_interaction", "task", "project"] as const)(
  "%s scalar sorts use numeric values, hidden projections, stable ties and null-last keyset pages",
  async (objectKey) => {
    const score = columnDefinition.parse({
      id: crypto.randomUUID(),
      name: "Score",
      type: "number",
    });
    await provisionExtensionFields(ctx(), {
      objectKey,
      owner: "workspace",
      expectedSchemaVersion: 0,
      fields: [score],
    });
    const made: { entityId: string; score: number | null }[] = [];
    for (const value of [10, 2, 2, null, null]) {
      const record = await recordFixtures[objectKey](ctx());
      made.push({ entityId: record.entityId, score: value });
      if (value !== null)
        await patchObjectExtensions(ctx(), {
          objectKey,
          entityId: record.entityId,
          expectedSchemaVersion: 1,
          expectedVersion: 0,
          set: { [score.id]: value },
        });
    }
    for (const direction of ["asc", "desc"] as const) {
      const expected = made
        .toSorted((a, b) => {
          if (a.score === b.score) return a.entityId.localeCompare(b.entityId);
          if (a.score === null) return 1;
          if (b.score === null) return -1;
          return direction === "asc" ? a.score - b.score : b.score - a.score;
        })
        .map((record) => record.entityId);
      const ids: string[] = [];
      let afterEntityId: string | undefined;
      for (let pageIndex = 0; pageIndex < made.length; pageIndex++) {
        const page = await queryObjectExtensions(ctx(), {
          objectKey,
          expectedSchemaVersion: 1,
          fieldIds: [],
          limit: 2,
          sort: { fieldId: score.id, direction },
          afterEntityId,
        });
        ids.push(...page.records.map((record) => record.entityId));
        expect(page.records.every((record) => Object.keys(record.values).length === 0)).toBe(true);
        afterEntityId = page.afterEntityId ?? undefined;
        if (!afterEntityId) break;
      }
      expect(afterEntityId).toBeUndefined();
      expect(ids).toEqual(expected);
    }
  },
);
