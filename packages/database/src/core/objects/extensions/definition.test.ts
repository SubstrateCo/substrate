import { columnDefinition } from "@substrate/contracts/objects/fields";

import { ValidationError } from "../../../errors";
import { companyObject } from "../../contacts/objects";
import { compileObjectQuery } from "../query";
import { fieldColumnName, workspaceSchemaName } from "../storage/names";
import {
  extensionDefinition,
  extensionPatch,
  mergeObjectExtensions,
  parseExtensionFields,
  validateExtensionRefresh,
} from "./definition";
import { extensionReferenceKind } from "./types";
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
    gen.constantFrom(["contact", "contacts"], ["company", "companies"]),
    gen.constantFrom("org-a", "org-b", 'org."quoted"'),
    gen.int(-100, 100),
    ([objectKey, table], organizationId, value) => {
      const local = extensionDefinition(organizationId, {
        organizationId,
        objectKey,
        revision: 1,
        writeRevision: 0,
        retiredFieldIds: [],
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
  retiredFieldIds: [],
  fields: [
    { owner: "workspace", definition: text },
    { owner: "workspace", definition: number },
  ],
});

test("the workspace definition omits retired IDs without changing the native command bindings", () => {
  const native = companyObject("org");
  const merged = mergeObjectExtensions(native, {
    organizationId: "org",
    objectKey: "company",
    revision: 2,
    writeRevision: 0,
    retiredFieldIds: ["website", number.id],
    fields: [
      { owner: "workspace", definition: { ...text, name: "Website" } },
      { owner: "workspace", definition: number },
    ],
  });
  expect(merged.fields.website).toBeUndefined();
  expect(merged.fields[number.id]).toBeUndefined();
  expect(merged.fields[text.id]?.label).toBe("Website");
  expect(native.fields.website.binding.key).toBe("contacts.domain.website");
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
  expect(() => extensionPatch(definition, {}, {}, ["title"])).toThrow(ValidationError);
  expect(() => extensionPatch(definition, {}, { [number.id]: 0 }, ["title", number.id])).toThrow(
    "An extension field cannot be set and cleared together.",
  );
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
  const forged = { ...text, requiredForIdentity: false, canDelete: true };
  expect(() => parseExtensionFields([forged])).toThrow(ValidationError);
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
    retiredFieldIds: [],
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

test("public exact extension targets normalize to the stored reference discriminator", () => {
  const targetTableId = crypto.randomUUID();
  const field = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Invoices",
    type: "record",
    types: ["table_row"],
    targetTableId,
    multiple: true,
  });
  const [normalized] = parseExtensionFields([field]);
  expect(normalized!.reference).toEqual({
    target: { type: "table", tableId: targetTableId },
    inverse: "referenced_by_extension",
  });
  expect(extensionReferenceKind(normalized!)).toBe(`record:${targetTableId}`);
  expect(parseExtensionFields([normalized!])).toEqual([normalized!]);
});

test("extension references reject disagreement between public and explicit exact targets", () => {
  const field = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Invoices",
    type: "record",
    types: ["table_row"],
    targetTableId: crypto.randomUUID(),
  });
  for (const target of [
    { type: "table", tableId: crypto.randomUUID() } as const,
    { type: "entities", types: ["table_row"] } as const,
  ]) {
    expect(() =>
      parseExtensionFields([
        {
          ...field,
          reference: { target, inverse: "referenced_by_extension" },
        },
      ]),
    ).toThrow(ValidationError);
  }
});
