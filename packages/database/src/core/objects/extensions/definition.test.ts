import { columnDefinition } from "@substrate/contracts/objects/fields";

import { ValidationError } from "../../../errors";
import { compileObjectQuery } from "../query";
import { fieldColumnName, workspaceSchemaName } from "../storage/names";
import {
  extensionDefinition,
  extensionPatch,
  parseExtensionFields,
  validateExtensionRefresh,
} from "./definition";
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { expect, test } from "bun:test";
import { PgDialect } from "drizzle-orm/pg-core";

const text = columnDefinition.parse({ id: crypto.randomUUID(), name: "Region", type: "text" });
const number = columnDefinition.parse({ id: crypto.randomUUID(), name: "Score", type: "number" });
const dialect = new PgDialect();

propTest(
  "contact filters and sorts target the workspace column even when the field is hidden",
  property(
    gen.constantFrom(
      ["contact", "contacts"],
      ["company", "companies"],
      ["contact_interaction", "contact_interactions"],
    ),
    gen.constantFrom("org-a", "org-b", 'org."quoted"'),
    gen.int(-100, 100),
    ([objectKey, table], organizationId, value) => {
      const local = extensionDefinition(organizationId, {
        organizationId,
        objectKey,
        revision: 1,
        writeRevision: 0,
        fields: [{ owner: "workspace", definition: number }],
      });
      const { where, orderBy } = compileObjectQuery(local, {
        fieldIds: [],
        filters: [{ fieldId: number.id, operator: "eq", value }],
        sort: { fieldId: number.id, direction: "desc" },
      });
      const schema = workspaceSchemaName({ organizationId });
      const target = `"${schema}"."${table}"."${fieldColumnName(number.id)}"`;
      expect(dialect.sqlToQuery(where!)).toMatchObject({
        sql: `${target} IS NOT DISTINCT FROM $1`,
        params: [value],
      });
      expect(dialect.sqlToQuery(orderBy!).sql).toBe(`${target} DESC NULLS LAST`);
    },
  ),
);

const definition = extensionDefinition("org", {
  organizationId: "org",
  objectKey: "company",
  revision: 1,
  writeRevision: 0,
  fields: [
    { owner: "workspace", definition: text },
    { owner: "workspace", definition: number },
  ],
});

test("sparse patches use shared codecs and diffs without dropping omitted values", () => {
  const before = { [text.id]: "North", [number.id]: 0 };
  expect(extensionPatch(definition, before, { [text.id]: "South" }, [])).toEqual({
    values: { [text.id]: "South", [number.id]: 0 },
    changedFields: [text.id],
  });
  expect(extensionPatch(definition, before, { [number.id]: 0 }, []).changedFields).toEqual([]);
  expect(extensionPatch(definition, before, {}, [text.id]).values).toEqual({ [number.id]: 0 });
  expect(() => extensionPatch(definition, before, { [number.id]: "bad" }, [])).toThrow(
    ValidationError,
  );
});

test("extensions cannot write native fields or claim another owner's field", () => {
  expect(() => extensionPatch(definition, {}, { title: "Bypass" }, [])).toThrow(ValidationError);
  expect(() =>
    validateExtensionRefresh([{ owner: "other", definition: text }], "workspace", [text]),
  ).toThrow(ValidationError);
  expect(() =>
    validateExtensionRefresh([{ owner: "workspace", definition: text }], "workspace", []),
  ).toThrow(ValidationError);
  expect(() =>
    validateExtensionRefresh([{ owner: "workspace", definition: text }], "workspace", [
      { ...text, name: "Area" },
    ]),
  ).not.toThrow();
});

test("record extensions emit broad target and inverse metadata and reject mismatched precise targets", () => {
  const record = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Company",
    type: "record",
    types: ["company"],
    multiple: true,
  });
  const schema = {
    organizationId: "org",
    objectKey: "company" as const,
    revision: 1,
    writeRevision: 0,
    fields: [{ owner: "workspace", definition: record }],
  };
  expect(extensionDefinition("org", schema).fields[record.id]!.reference).toEqual({
    target: { type: "entities", types: ["company"] },
    inverse: "referenced_by_extension",
  });
  expect(extensionDefinition("org", schema).fields[record.id]!.cardinality).toBe("many");
  expect(() =>
    parseExtensionFields([
      {
        ...record,
        reference: {
          target: { type: "table", tableId: crypto.randomUUID() },
          inverse: "referenced_by_extension",
        },
      },
    ]),
  ).toThrow(ValidationError);
  expect(() =>
    parseExtensionFields([
      {
        ...record,
        reference: {
          target: { type: "entities", types: ["project"] },
          inverse: "referenced_by_extension",
        },
      },
    ]),
  ).toThrow(ValidationError);
});
