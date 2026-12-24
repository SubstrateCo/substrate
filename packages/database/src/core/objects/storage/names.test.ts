import { ValidationError } from "../../../errors";
import { objectTableName, fieldColumnName, workspaceSchemaName } from "./names";
import { expect, test } from "bun:test";

test("workspace storage distinguishes opaque organization IDs beyond the PostgreSQL name limit", () => {
  const prefix = `Org."${"a".repeat(64)}`;
  const first = workspaceSchemaName({ organizationId: `${prefix}A` });
  expect(first).toMatch(/^ws_[0-9a-f]{60}$/);
  expect(first).not.toBe(workspaceSchemaName({ organizationId: `${prefix}a` }));
  expect(() => workspaceSchemaName({ organizationId: "" })).toThrow(ValidationError);
});

test("physical names are stable across deployments and UUID casing", () => {
  expect(workspaceSchemaName({ organizationId: "abc" })).toBe(
    "ws_ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f200",
  );
  const id = "018fa81e-ff00-7000-8000-000000000001";
  expect(objectTableName(id)).toBe("obj_018fa81eff0070008000000000000001");
  expect(fieldColumnName(id.toUpperCase())).toBe("f_018fa81eff0070008000000000000001");
});

test("invalid object and field IDs cannot select native storage", () => {
  for (const value of ["tasks", "public.entities", "status", 'a"b']) {
    expect(() => objectTableName(value)).toThrow(ValidationError);
    expect(() => fieldColumnName(value)).toThrow(ValidationError);
  }
});
