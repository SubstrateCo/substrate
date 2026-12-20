import { defineObject, fieldCodec, prepareObjectPatch, scalarFieldBinding } from "./index";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { z } from "zod";

test("datetime normalization prevents a false change for the same instant", () => {
  const codec = fieldCodec((value) =>
    z.iso
      .datetime({ offset: true })
      .transform((date) => new Date(date).toISOString())
      .parse(value),
  );
  const definition = defineObject({
    organizationId: "org-a",
    identity: { kind: "builtin", key: "sample" },
    revision: 1,
    fields: {
      due: {
        owner: "sample",
        label: "Due",
        type: "datetime",
        cardinality: "one",
        operations: ["read", "write"],
        codec,
        binding: scalarFieldBinding({
          key: "sample.due",
          partition: "domain",
          type: "datetime",
          codec,
          select: sql<string>`due`,
          read: (record) => codec.parse(record.due),
        }),
      },
    },
  });
  const result = prepareObjectPatch(
    definition,
    { due: "2026-01-01T00:00:00.000Z" },
    {
      due: "2026-01-01T02:00:00+02:00",
    },
  );
  expect(result.normalized.due).toBe("2026-01-01T00:00:00.000Z");
  expect(result.changes).toEqual([]);
});
