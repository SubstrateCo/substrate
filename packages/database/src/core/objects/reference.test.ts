import { ValidationError } from "../../errors";
import type { ObjectReference } from "./api";
import { defineObject } from "./definition";
import { fieldCodec } from "./scalars";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { z } from "zod";

function definition(reference: ObjectReference) {
  return defineObject({
    organizationId: "org",
    identity: { kind: "builtin", key: "example" },
    revision: 1,
    fields: {
      related: {
        owner: "example",
        label: "Related",
        type: "record",
        cardinality: "many",
        reference,
        operations: ["read"],
        protected: true,
        codec: fieldCodec((value) => z.array(z.uuid()).parse(value)),
        binding: {
          key: "example.related",
          partition: "relations",
          select: sql<string[]>`ARRAY[]::uuid[]`,
          read: (record) => z.array(z.uuid()).parse(record.related),
        },
      },
    },
  });
}

test("reference descriptions reject missing entity targets, table identity and inverse names", () => {
  for (const reference of [
    { target: { type: "entities", types: [] }, inverse: "relatedBy" },
    { target: { type: "table", tableId: "" }, inverse: "relatedBy" },
    { target: { type: "entities", types: ["company"] }, inverse: " " },
  ] satisfies ObjectReference[]) {
    expect(() => definition(reference)).toThrow(ValidationError);
  }
});
