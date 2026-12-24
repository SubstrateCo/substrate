import { columnDefinition } from "@substrate/contracts/objects/fields";

import { ValidationError } from "../../../../errors";
import { workspaceSchemaName } from "../names";
import { workspaceFieldStatement } from "./plan";
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { expect } from "bun:test";
import { PgDialect } from "drizzle-orm/pg-core";

const dialect = new PgDialect();
const seed = 42017;
const id = gen
  .int(0, 65535)
  .map((n) => `abcdefab-0000-4000-8000-${n.toString(16).padStart(12, "0")}`);
const hostile = gen.constantFrom(
  '"; DROP TABLE tasks; --',
  "public.tasks",
  "💡".repeat(20),
  "__proto__",
  "constructor",
);
const types = {
  checkbox: "boolean",
  date: "date",
  datetime: "timestamptz",
  number: "double precision",
  text: "text",
  url: "text",
  select: "text",
  multi_select: "text[]",
  record: null,
  lookup: null,
};

propTest(
  "only ordered scalar definitions affect DDL; workspace and object determine its sole target",
  { seed },
  property(
    gen.array(gen.constantFrom(...Object.keys(types)), { maxLength: 50 }),
    hostile,
    gen.constantFrom(
      ["project", "projects"],
      ["task", "tasks"],
      ["contact", "contacts"],
      ["company", "companies"],
      ["contact_interaction", "contact_interactions"],
    ),
    (kinds, name, [key, table]) => {
      const fields = kinds.map((type, index) => {
        const base = {
          id: `abcdefab-0000-4000-8000-${String(50 - index).padStart(12, "0")}`,
          name,
          type,
        };
        if (type === "record") return columnDefinition.parse({ ...base, types: ["task"] });
        if (type === "lookup")
          return columnDefinition.parse({
            ...base,
            referenceFieldId: "abcdabcd-0000-4000-8000-000000000001",
            targetFieldId: "title",
          });
        if (type === "select" || type === "multi_select")
          return columnDefinition.parse({ ...base, options: [] });
        return columnDefinition.parse(base);
      });
      const expected = fields.flatMap((field) =>
        field.type === "record" || field.type === "actor" || field.type === "lookup"
          ? []
          : [`ADD COLUMN "f_${field.id.replaceAll("-", "")}" ${types[field.type]}`],
      );
      for (const organizationId of [name, `${name}2`]) {
        const statement = workspaceFieldStatement(organizationId, key, fields);
        if (!expected.length) {
          expect(statement).toBeUndefined();
          continue;
        }
        const target = `"${workspaceSchemaName({ organizationId })}"."${table}"`;
        expect(dialect.sqlToQuery(statement!).sql).toBe(
          `ALTER TABLE ${target} ${expected.join(", ")}`,
        );
        const renamed = fields.map((field) => ({ ...field, name: "New label" }));
        expect(dialect.sqlToQuery(workspaceFieldStatement(organizationId, key, renamed)!)).toEqual(
          dialect.sqlToQuery(statement!),
        );
      }
    },
  ),
);

propTest(
  "malformed identifiers, unsupported types and aliases of the same physical name fail closed",
  { seed },
  property(id, hostile, (uuid, input) => {
    const field = { id: uuid, name: "Value", type: "date" } as const;
    // SAFETY: Pass an untrusted object key to exercise the runtime DDL allowlist.
    expect(() => workspaceFieldStatement("org", input as "task", [field])).toThrow(ValidationError);
    for (const invalid of [
      { ...field, id: uuid + input },
      { ...field, type: "actor", multiple: false },
      // SAFETY: Deliberately simulate a corrupt catalog entry to test runtime rejection.
      { ...field, type: input as "date" },
    ] as const) {
      expect(() => workspaceFieldStatement("org", "project", [invalid])).toThrow(ValidationError);
    }
    expect(() =>
      workspaceFieldStatement("org", "task", [
        field,
        { ...field, id: uuid.toUpperCase(), type: "checkbox" },
      ]),
    ).toThrow(ValidationError);
  }),
);
