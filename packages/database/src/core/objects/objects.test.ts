import { testDatabase } from "../../testing/database/connection";
import {
  compileObjectPredicate,
  compileObjectQuery,
  defineObject,
  extendObject,
  fieldCodec,
  nullableCodec,
  objectProjection,
  objectTitle,
  prepareObjectPatch,
  readObjectValues,
  resolveObjectFields,
  scalarFieldBinding,
} from "./index";
import { describe, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { z } from "zod";

const textCodec = fieldCodec((value) => z.string().parse(value));
const nameBinding = scalarFieldBinding({
  key: "entity.title",
  partition: "header",
  type: "text",
  codec: textCodec,
  select: sql<string>`entity_title`,
  read: (record) => textCodec.parse(record.title),
});
const name = {
  owner: "contacts",
  label: "Name",
  type: "text",
  cardinality: "one",
  operations: ["read", "write", "filter", "sort"],
  codec: textCodec,
  binding: nameBinding,
  title: (value: string) => value,
} as const;
const summaryCodec = nullableCodec(textCodec);
const summary = {
  ...name,
  label: "Summary",
  codec: summaryCodec,
  binding: scalarFieldBinding({
    key: "company.summary",
    partition: "domain",
    type: "text",
    codec: summaryCodec,
    select: sql<string | null>`company_summary`,
    read: (record) => summaryCodec.parse(record.summary),
  }),
};
const company = defineObject({
  organizationId: "org-a",
  identity: { kind: "builtin", key: "company" },
  revision: 1,
  primaryFieldId: "name",
  fields: { name, summary },
});
const dialect = new PgDialect();

describe("shared object definitions", () => {
  test("a same-label replacement cannot take the declared primary field's identity", () => {
    expect(() => defineObject({ ...company, fields: { replacement: name, summary } })).toThrow(
      "Field name is not in this object",
    );
  });

  test("field IDs are local to an organization and definition, never labels", () => {
    const first = defineObject({
      organizationId: "org-a",
      identity: { kind: "builtin", key: "contact" },
      revision: 2,
      fields: { shared: name },
    });
    const second = defineObject({
      organizationId: "org-b",
      identity: { kind: "builtin", key: "project" },
      revision: 1,
      fields: { shared: summary },
    });
    expect(prepareObjectPatch(first, {}, { shared: "Acme" }).partitions.get("header")).toEqual({
      shared: "Acme",
    });
    expect(prepareObjectPatch(second, {}, { shared: null }).partitions.get("domain")).toEqual({
      shared: null,
    });
    const resolved = { ...first, fields: resolveObjectFields(Object.entries(first.fields)) };
    expect(() => objectProjection(resolved, ["Name"])).toThrow("not in this object");
  });

  test("rejects duplicate IDs, unknown bindings, protected writes and owner overrides", () => {
    expect(() =>
      resolveObjectFields([
        ["name", name],
        ["name", summary],
      ]),
    ).toThrow("more than once");
    expect(() => resolveObjectFields([["name", name]], new Set(["other"]))).toThrow(
      "Unknown field binding",
    );
    expect(() => extendObject(company, [["name", { ...name, owner: "workspace" }]])).toThrow(
      "more than once",
    );
    const protectedObject = defineObject({
      ...company,
      fields: { name: { ...name, protected: true } },
    });
    expect(() => prepareObjectPatch(protectedObject, {}, { name: "changed" })).toThrow(
      "native command",
    );
    expect(() => prepareObjectPatch(protectedObject, { name: "old" }, {}, ["name"])).toThrow(
      "native command",
    );
  });

  test("rejects filterable definitions without a code-owned predicate", () => {
    expect(() =>
      defineObject({
        ...company,
        fields: { name: { ...name, binding: { ...nameBinding, predicate: undefined } } },
      }),
    ).toThrow("no predicate binding");
  });
});

describe("shared projections and changes", () => {
  test("one injected field drives projection, filtering, mutation and change detection", () => {
    const definition = extendObject(company, [["internalNote", { ...summary, owner: "test" }]]);
    const query = compileObjectQuery(definition, {
      fieldIds: ["internalNote"],
      filters: [{ fieldId: "internalNote", operator: "eq", value: "review" }],
    });
    const mutation = prepareObjectPatch(
      definition,
      { internalNote: "draft" },
      { internalNote: "review" },
    );
    expect(Object.keys(query.selection)).toEqual(["internalNote"]);
    expect(dialect.sqlToQuery(query.where!).params).toEqual(["review"]);
    expect(mutation.after.internalNote).toBe("review");
    expect(mutation.changes.map((change) => change.fieldId)).toEqual(["internalNote"]);
    expect(mutation.partitions.get("domain")).toEqual({ internalNote: "review" });
  });

  test("selects only requested keys and reads native storage bindings", () => {
    const selection = objectProjection(company, ["name"]);
    expect(Object.keys(selection)).toEqual(["name"]);
    expect(selection.name).toBe(nameBinding.select);
    expect(
      readObjectValues(company, { title: "Acme", summary: "Logistics", privateField: "hidden" }),
    ).toEqual({
      name: "Acme",
      summary: "Logistics",
    });
  });

  test("normalizes, ignores omissions, retains extensions, and partitions actual changes", () => {
    const extended = extendObject(company, [["workspaceNote", { ...summary, owner: "workspace" }]]);
    const before = { name: "Acme", summary: "before", workspaceNote: "keep" };
    const result = prepareObjectPatch(extended, before, { name: undefined, summary: null });
    expect(result.after).toEqual({ name: "Acme", summary: null, workspaceNote: "keep" });
    expect(result.changes).toEqual([
      { fieldId: "summary", partition: "domain", before: "before", after: null },
    ]);
    expect([...result.partitions]).toEqual([["domain", { summary: null }]]);
    expect(prepareObjectPatch(company, { name: "Acme" }, { name: "Acme" }).changes).toEqual([]);
    expect(before.summary).toBe("before");
  });

  test("explicit clear is distinct from omission and cannot conflict with a set", () => {
    const cleared = prepareObjectPatch(company, { name: "Acme" }, {}, ["name"]);
    expect(Object.hasOwn(cleared.after, "name")).toBe(false);
    expect(cleared.changes).toEqual([
      { fieldId: "name", partition: "header", before: "Acme", after: undefined },
    ]);
    expect(() => prepareObjectPatch(company, {}, { name: "Acme" }, ["name"])).toThrow(
      "set and cleared",
    );
    expect(() => prepareObjectPatch(company, {}, { unrelated: "no" })).toThrow(
      "not in this object",
    );
  });

  test("derives titles by binding and truncates Unicode code points", () => {
    expect(objectTitle(company, { name: "  Acme  " })).toBe("Acme");
    expect(Array.from(objectTitle(company, { name: "😀".repeat(501) }))).toHaveLength(500);
    expect(objectTitle(company, {})).toBe("");
  });
});

describe("shared query compilation", () => {
  test("range filters preserve direction and include the boundary only for inclusive operators", async () => {
    const binding = scalarFieldBinding({
      key: "amount",
      partition: "domain",
      type: "number",
      codec: fieldCodec((value) => z.number().parse(value)),
      select: sql<number>`amount`,
      read: (record) => record.amount,
    });
    for (const [operator, expected] of [
      ["gt", [3]],
      ["gte", [2, 3]],
      ["lt", [1]],
      ["lte", [1, 2]],
    ] as const) {
      const rows = await testDatabase.execute<{ amount: number }>(sql`
        SELECT amount FROM generate_series(1, 3) AS amount
        WHERE ${binding.predicate!(operator, 2)} ORDER BY amount
      `);
      expect(rows.map((row) => row.amount)).toEqual([...expected]);
    }
  });

  test("hidden filters and sorts do not expand the public projection; values remain parameters", () => {
    const query = compileObjectQuery(company, {
      fieldIds: ["name"],
      filters: [{ fieldId: "summary", operator: "contains", value: "'; DROP TABLE companies;--" }],
      sort: { fieldId: "summary", direction: "desc" },
    });
    expect(Object.keys(query.selection)).toEqual(["name"]);
    const predicate = dialect.sqlToQuery(query.where!);
    expect(predicate.params).toEqual(["'; DROP TABLE companies;--"]);
    expect(predicate.sql).not.toContain("DROP TABLE");
    expect(predicate.sql).toContain("company_summary");
    expect(dialect.sqlToQuery(query.orderBy!).sql).toBe("company_summary DESC NULLS LAST");
  });

  test("enforces field and operator allowlists before invoking bindings", () => {
    const restricted = defineObject({
      ...company,
      fields: {
        name: { ...name, operators: ["eq"] },
        summary: { ...summary, operations: ["read"] },
      },
    });
    expect(() =>
      compileObjectPredicate(restricted, { fieldId: "name", operator: "contains", value: "a" }),
    ).toThrow("does not allow contains");
    expect(() =>
      compileObjectPredicate(restricted, { fieldId: "summary", operator: "eq", value: "a" }),
    ).toThrow("does not allow filter");
    expect(() =>
      compileObjectPredicate(company, { fieldId: "name", operator: "gt", value: "a" }),
    ).toThrow("require numbers or dates");
  });
});
